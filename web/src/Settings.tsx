import { BirthdayCard } from './BirthdayWelcome.tsx'
import { importLeftOut } from './importSummary.ts'
import { DeviceKindSelect, SeesFamilySwitch, SendMessageForm } from './settingsControls.tsx'
import { createContext, Fragment, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import RoutineModeSettings from './RoutineModeSettings.tsx'
import { AppContext, useApp } from './AppContext.tsx'
import { DOCS_URL } from './Help.tsx'
import { api, ApiError, clearKey, MOCK, PUSH_SUB_ID_KEY } from './api.ts'
import { securityHint } from './securityActivity.ts'
import SecurityActivitySheet from './SecurityActivitySheet.tsx'
import type { Account, ApiKey, CalendarEntry, List, Category, HiddenEvent, ColorScheme, CustomColors, Density, DeviceDensity, Features, GeocodeResult, GooglePhotos, HostEvent, Me, Member, SecurityEvent, Passkey, Providers, PushSubscription, RemoteCalendar, Settings, TempCheckSettings, TextScale, ThemeMode, TimeFormat, Typeface, Webhook } from './types.ts'
import { connectCalendar, ProviderForm, PublicUrlRow } from './ProviderConfig.tsx'
import { familyLinkHint, revoked, signInHint } from './calendarReconnect.ts'
import { CATEGORY_EMOJI, CATEGORY_PRESETS, MEMBER_EMOJI, MEMBER_PALETTE, nextPaletteColor, REMINDER_OPTIONS } from './types.ts'
import Sheet from './Sheet.tsx'
import { SchemePickerSheet, TypefaceRow } from './SchemePicker.tsx'
import TidbitsSheet, { DeviceTidbitRows } from './TidbitsSheet.tsx'
import { SOURCE_TITLES, tidbitSummary } from './tidbits.ts'
import { appearanceChips, featuresSummary, nightHoursChips, nightSummary, timeCuesSummary, type Chip } from './settingsSummary.ts'
import { MAX_WARNING_TIMES, REPEAT_EVERY, REPEAT_WITHIN, warningTimes, type TransitionReminders, type WarningRepeat } from './transitions.ts'
import { MemberPicker } from './MemberPicker.tsx'
import CalendarFilterSheet, { HiddenEventsSheet } from './CalendarFilterSheet.tsx'
import { filterSummary } from './calendarFilter.ts'
import TimezoneField from './TimezoneField.tsx'
import PickField, { Choose, PickSwatch } from './PickField.tsx'
import { AnyEmojiField, AvatarPicker } from './AnyEmojiField.tsx'
import { isValidAvatar } from './emoji.ts'
import { accentFill, colorName, inkFor } from './color.ts'
import { BellIcon, ChevronDown, ChevronRight, KeyIcon, LinkIcon, LockIcon, MonitorIcon, PaletteIcon, PlusIcon, SearchIcon, TrashIcon, WebhookIcon, XIcon } from './icons.tsx'
import { CustomColorSwatch } from './ColorSwatch.tsx'
import { ColorClashHint, ColorClashNote } from './ColorClash.tsx'
import { useIsPhone } from './useIsPhone.ts'
import { CALENDAR_VIEWS, availableStartPage, startPages, viewLabel } from './calendarViews.ts'
import { useNavMode, setNavPref, type NavPref } from './useNavMode.ts'
import { familyNightFields, nightFieldsFor, ownsNight, toNightLook, type NightFields } from './saverSources.ts'
import { DEFAULT_ACCENT, effectiveDensity, resolveColors, setDeviceAppearance, useDeviceAppearance, type DeviceAppearance, type LockedView, type SaverSource } from './useTheme.ts'
import { screenScale, SCREEN_SCALES } from './screenScale.ts'
import { deviceKindHint, deviceKindOf, deviceKindSaid, deviceKindValue, parseDeviceKind, wallDefaultsOn, widgetParent, type DeviceKind } from './wallScreen.ts'
import { PIN_RE } from './quietPin.ts'
import { baseFromPalette, DEFAULT_SKIN_ID, findSkin, getSkin, OLD_BACKGROUNDS, paletteChecks, paletteOf, seasonalSkinId, skinName, tokensFor, type CustomScheme, type Palette } from './skins.ts'
import { SAVER_PREVIEW_EVENT } from './Screensaver.tsx'
import type { ClockPos } from './nightClock.ts'
import { countDrawings } from './drawings-db.ts'
import { inFrame, passkeysSupported, registerPasskey } from './webauthn.ts'
import { QrCode } from './App.tsx'
import { InstallRow } from './Install.tsx'
import { appChoreNudgeAnyone, setAppChoreNudgeAnyone, appNativePush, appPushReady, appPushProblem, setAppPushEnabled, addAppTile, appKidDoses, appLiveActivities, appMedicineNames, appNotificationSettings, appPlatform, appQuickSettingsTiles, appStatusBarHidden, inNativeApp, liveActivitiesLine, openAppNotificationSettings, setAppKidDoses, setAppMedicineNames, setAppStatusBarHidden } from './native.ts'
import { useDialog } from './dialog.tsx'
import { BoardPresetRows, DeviceBoardLayoutRows } from './BoardEditor.tsx'
import { TEMP_CHECK_OFF } from './tempCheck.ts'
import { EVENING_TIMES } from './journal.ts'
import { deviceTimeFormat, formatTime, resolveHour12 } from './timeFormat.ts'
import { tzCity } from './timezone.ts'
import { MedicationsToggle } from './MedicationSettings.tsx'
import { CheckRow, Switch, announce, pressable, reducedMotion, Segmented } from './a11y.tsx'
import { FEATURE_ROWS } from './featureConfig.ts'
import { Brand } from './Brand.tsx'
import { filterSettings, jumpChipLabel, linkTab, SEARCH_ALIASES, matchesAll, queryWords, readOpen, showJumpChips, tabsShown, writeOpen } from './settingsSearch.ts'
import { ChipFace, Face } from './Face'
import { everyoneWord, helpersLast } from './family.ts'
import { PictureSheet } from './MemberPicture.tsx'
import { EVENT_LENGTHS } from './eventEnd.ts'
import { CommunityCalendars } from './Outings.tsx'
import { VillageSettings } from './Village.tsx'
import { incomingVillageInvite, VILLAGE_SETTINGS } from './villageInvite.ts'
import { TaskAppsRows } from './TaskApps.tsx'
import { appName } from './taskSync.ts'
import { intlLocale, lang, shortDate, languageName, LANGUAGES, pickLang, t, tc, tn, type Lang, msg, tm } from './i18n.ts'

// Mirrors BusEventType in server/src/bus.ts.
const BUS_EVENTS = ['announcement.changed', 'member.changed', 'calendar.changed', 'calendar.synced', 'events.changed', 'chore.changed', 'chore.completed', 'chore.uncompleted', 'chore.pending', 'chore.rejected', 'chore.suggestion.changed', 'checkin.completed', 'tempcheck.changed', 'list.changed', 'list.item.changed', 'category.changed', 'settings.changed', 'sticker.changed', 'reward.changed', 'reward.redeemed', 'reward.approved', 'reward.declined', 'reward.given', 'points.awarded', 'points.removed', 'recipe.changed', 'recipe.tag.changed', 'meal.changed', 'restaurant.changed', 'photo.changed', 'tracker.changed', 'newscast.posted', 'newscast.changed', 'poll.changed', 'outing.changed', 'upkeep.changed', 'upkeep.done', 'upkeep.due', 'contact.changed', 'contact.category.changed', 'plugin.action', 'display.paired', 'display.night_screen']

type SettingsTab = 'general' | 'family' | 'calendars' | 'access'
const SETTINGS_TABS: { key: SettingsTab; label: string; admin?: boolean }[] = [
  { key: 'general', label: msg('General') },
  { key: 'family', label: msg('Family') },
  { key: 'calendars', label: msg('Calendars'), admin: true },
  { key: 'access', label: msg('Access'), admin: true },
]

export default function SettingsView({ inviteDraft, setInviteDraft }: { inviteDraft: string | null; setInviteDraft: (invite: string) => void }) {
  const { settings, members, categories, toast, reloadCore } = useApp()
  const [openAccountId, setOpenAccountId] = useState<string | null>(null)
  // The tab rides in the hash query (#/settings?tab=family) so reloads and links keep it; an OAuth
  // return (?account=...) lands on Calendars, where the new account's calendar picker opens.
  const tabFromHash = (): SettingsTab => {
    const q = new URLSearchParams(location.hash.split('?')[1] || '')
    if (q.get('account') || q.get('oauthError') || q.get('taskAccount') || q.get('taskError')) return 'calendars'
    const v = linkTab(q.get('tab'), q.get('section'))
    return SETTINGS_TABS.some(x => x.key === v) ? (v as SettingsTab) : 'general'
  }
  const [tab, setTab] = useState<SettingsTab>(tabFromHash)
  // The spot a link points at (section=…), or the family's Night card when back from Google Photos.
  const jumpFromHash = () => { const q = new URLSearchParams(location.hash.split('?')[1] || ''); return q.get('section') ?? (q.get('googlePhotos') ? 'night' : null) }
  const [jumpTo, setJumpTo] = useState(jumpFromHash)
  useLayoutEffect(() => {
    const captureInvite = () => {
      const invite = incomingVillageInvite(location.hash)
      if (!invite) return
      history.replaceState(history.state, '', VILLAGE_SETTINGS)
      setInviteDraft(invite)
    }
    const onHash = () => {
      if (!location.hash.startsWith('#/settings')) return
      captureInvite()
      setTab(tabFromHash())
      setJumpTo(jumpFromHash())
    }
    captureInvite()
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [setInviteDraft])
  // Picking a tab during a search ends it, so the tab shows whole.
  const pickTab = (next: SettingsTab) => { setTab(next); setQuery(''); setSearchShut(new Set()); history.replaceState(history.state, '', `#/settings?tab=${next}`) }
  // Fails CLOSED to the display-only view until /api/me answers — a display key must never see
  // admin sections, even briefly, if the check is slow or fails.
  const [me, setMe] = useState<Me>({ scope: 'display', keyName: '', kind: 'api' })
  // Bumped when passkeys or recovery codes change, so the "second way in" nudge re-checks.
  const [accessTick, setAccessTick] = useState(0)
  const bumpAccess = () => setAccessTick(n => n + 1)

  useEffect(() => {
    const q = new URLSearchParams(location.hash.split('?')[1] || '')
    const account = q.get('account')
    if (account) setOpenAccountId(account)
    // Provider sign-in that didn't finish (routes/oauth.ts sends "<kind>:<reason>"). Say so once
    // and drop it from the hash so a reload doesn't repeat it.
    const oauthError = q.get('oauthError')
    if (oauthError) {
      const [kind, ...rest] = oauthError.split(':')
      const reason = rest.join(':').trim()
      const who = kind === 'google' ? 'Google' : 'Microsoft'
      toast(reason === 'canceled' ? t('{who} sign-in canceled — nothing was connected', { who }) : t('{who} connection failed: {reason}', { who, reason }), true)
      q.delete('oauthError')
      history.replaceState(history.state, '', `#/settings${q.toString() ? `?${q}` : ''}`)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const [meReady, setMeReady] = useState(false)
  useEffect(() => { api.meStrict().then(setMe).catch(() => setMe({ scope: 'display', keyName: '', kind: 'api' })).finally(() => setMeReady(true)) }, [])
  // General's cards fold up. Each device keeps the ones it opened. A search looks through every
  // tab and opens every match (and a header tapped during a search folds just for that search).
  const [open, setOpen] = useState(readOpen)
  const [query, setQuery] = useState('')
  const [searchShut, setSearchShut] = useState<Set<string>>(new Set())
  const words = queryWords(query)
  const flip = (set: Set<string>, key: string, on = !set.has(key)) => { const n = new Set(set); if (on) n.add(key); else n.delete(key); return n }
  const toggle = (key: string, on?: boolean) => {
    if (words.length) { setSearchShut(s => flip(s, key, on === undefined ? undefined : !on)); return }
    setOpen(s => { const n = flip(s, key, on); writeOpen(n); return n })
  }
  const search = (q: string) => { setQuery(q); if (!q.trim()) setSearchShut(new Set()) }

  // Display keys get the everyday tabs; the admin-only ones (calendar accounts, displays,
  // passkeys, API keys, webhooks) aren't rendered at all.
  const isDisplay = me.scope === 'display'
  const tabs = SETTINGS_TABS.filter(x => !x.admin || !isDisplay).map(x => ({ ...x, label: tm(x.label) }))
  const current = tabs.some(x => x.key === tab) ? tab : 'general'

  // A link to one spot in a tab (#/settings?tab=general&section=board-layout, from the Board's
  // Manage layouts): once /api/me has answered (so the parent-only sections above it are in place
  // and don't push it back down), open the card it's in and scroll to it.
  useEffect(() => {
    if (!meReady || !jumpTo) return
    const el = document.getElementById(jumpTo)
    if (!el) { setJumpTo(null); return }
    if (query) { search(''); return } // runs again without the search
    const key = el.closest<HTMLElement>('[data-acc]')?.dataset.acc
    if (key && !open.has(key)) { toggle(key, true); return } // runs again once it's open
    el.closest('details')?.setAttribute('open', '')
    if (jumpTo === 'village' && inviteDraft) document.getElementById('village-title')?.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
    const q = new URLSearchParams(location.hash.split('?')[1] || '')
    if (q.has('section')) { q.delete('section'); q.set('tab', current); history.replaceState(history.state, '', `#/settings?${q}`) }
    setJumpTo(null)
  }, [meReady, jumpTo, open, query]) // eslint-disable-line react-hooks/exhaustive-deps


  // Search hides what doesn't match, straight in the page, and again whenever the page changes.
  const panelRef = useRef<HTMLDivElement>(null)
  const [hits, setHits] = useState(0)
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const apply = () => setHits(filterSettings(panel, query))
    apply()
    if (!words.length) return
    const watch = new MutationObserver(apply)
    watch.observe(panel, { childList: true, subtree: true, characterData: true })
    return () => watch.disconnect()
  }, [query, current]) // eslint-disable-line react-hooks/exhaustive-deps

  const villageSection = (inviteDraft || (!isDisplay && settings.features.village)) && (
    <Section id="village" title={t('Village')} keywords={[t('Groups'), t('Invite a family')]}>
      {!meReady ? <p className="settings-row-sub" role="status">{t('Loading…')}</p>
        : isDisplay ? <p className="settings-row-sub">{t('Open this invite on a parent’s device.')}</p>
        : settings.features.village ? <VillageSettings key={inviteDraft ?? ''} toast={toast} initialInvite={inviteDraft} />
        : <EnableVillageForInvite onSaved={reloadCore} toast={toast} />}
    </Section>
  )

  return (
    <div className="content scroll-y">
      <div className="settings-scroll">
        {/* The page's h1 (App.tsx) is for screen readers; this is the same title, for eyes. */}
        <div className="settings-page-title" aria-hidden="true">{t('Settings')}</div>
        <div className="settings-tabs">
          <Segmented tabs idBase="settings-tab" label={t('Settings sections')} value={current} onChange={pickTab} options={tabs} />
        </div>
        <SettingsSearch query={query} onChange={search} />
        {showJumpChips(current, words.length > 0) && <JumpChips panel={panelRef} />}
        <div className="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${current}`} ref={panelRef}>
        <AccordionCtx.Provider value={current === 'general' || words.length ? { open, toggle, words, shut: searchShut } : null}>
          {words.length > 0 && hits === 0 && <p className="settings-search-none" role="status">{t('No settings match “{query}”', { query: query.trim() })}</p>}
          {tabsShown(current, tabs.map(x => x.key), words.length > 0).map(k => <Fragment key={k}>
            {words.length > 0 && <div className="settings-group-head settings-tab-head"><h2 className="settings-group-title">{tabs.find(x => x.key === k)?.label}</h2></div>}
            {k === 'general' && <>
              <LanguageSection />
              {/* Family settings are for parent devices; a wall screen or kid's device only has its own. */}
              {!isDisplay && (
                <SettingsGroup title={t('For the whole family')} sub={t('Every screen and phone in the household uses these.')}>
                  <GeneralSection settings={settings} onSaved={reloadCore} toast={toast} isDisplay={false} />
                  <WeatherSection settings={settings} onSaved={reloadCore} toast={toast} />
                  <TidbitsSection settings={settings} onSaved={reloadCore} toast={toast} />
                  <Section id="board-presets" title={t('Board presets')}><div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}><BoardPresetRows toast={toast} /></div></Section>
                  <FeaturesSection settings={settings} onSaved={reloadCore} toast={toast} />
                  <AppearanceSection settings={settings} onSaved={reloadCore} toast={toast} />
                  <NightSection settings={settings} onSaved={reloadCore} toast={toast} />
                </SettingsGroup>
              )}
              <SettingsGroup title={t('Only on this device')} sub={t("Saved on this screen or phone. Other devices aren't affected.")}>
                <ThisDeviceOwnerSection me={me} toast={toast} />
                {isDisplay ? <ThisDisplaySection keyName={me.keyName} /> : <ThisDisplaySection />}
                <DeviceAppearanceSection />
                <TimeCuesSection />
                <NightScreenSection />
                <NotificationsSection toast={toast} />
                <TroubleshootSection keyName={isDisplay ? me.keyName : undefined} />
              </SettingsGroup>
            </>}
            {k === 'family' && <>
              {inviteDraft && villageSection}
              <MembersSection members={members} onChanged={reloadCore} toast={toast} canManage={!isDisplay} />
              <CategoriesSection categories={categories} onChanged={reloadCore} toast={toast} canManage={!isDisplay} />
              {/* Chore rules are family settings a display key can't save (auth.ts), like General's family group. */}
              {!isDisplay && settings.features.chores && <ChoreSettingsSection settings={settings} onSaved={reloadCore} toast={toast} />}
              {settings.features.chores && (!isDisplay || (me.deviceKind === 'kid' && appPlatform() === 'ios')) && <Section id="routine-mode" title={t('Routine mode')} keywords={[t('Allowed websites'), t('Free time'), 'Clever', 'Freckle', 'Safari']}><div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}><RoutineModeSettings /></div></Section>}
              {/* Away days live on their own page, so they keep working with Trips off. */}
              {!isDisplay && <Section id="away" title={t('Away days')} keywords={[t('Vacation'), t('Trips'), t('Handoff')]}>
                <p className="settings-row-sub">{t('When someone’s away, pause their chores and streaks, or hand chores to someone at home for those days.')}</p>
                <a className="btn btn-secondary" style={{ flex: "none", alignSelf: "flex-start" }} href="#/away"><span aria-hidden="true">✈️</span> {t('Open away days')}</a>
              </Section>}
              {settings.features.meals && <MealSettingsSection settings={settings} onSaved={reloadCore} toast={toast} readOnly={isDisplay} />}
              {!isDisplay && settings.features.lists && <ShoppingSettingsSection settings={settings} onSaved={reloadCore} toast={toast} />}
              {/* Community calendars are a parent's to manage (routes/outing-feeds.ts refuses walls and kids' devices). */}
              {!isDisplay && settings.features.outings !== false && <Section id="outings" title={t('Outings')}><CommunityCalendars /></Section>}
              {!inviteDraft && villageSection}
            </>}
            {k === 'calendars' && <>
              <CalendarsSection openAccountId={openAccountId} onOpenedAccount={() => setOpenAccountId(null)} toast={toast} />
              {/* Beside calendars: the same sign-ins, and connected accounts live here. */}
              {settings.features.lists && <Section id="todo-apps" title={t('To-do apps')} keywords={[appName('todoist'), appName('google'), appName('microsoft')]}><TaskAppsRows toast={toast} /></Section>}
              <CalendarProvidersSection toast={toast} />
            </>}
            {k === 'access' && <>
              <SecondWayInNudge tick={accessTick} />
              <DisplaysSection toast={toast} />
              <NotificationDevicesSection toast={toast} />
              <PasskeysSection me={me} toast={toast} onChanged={bumpAccess} />
              <RecoveryCodesSection toast={toast} onChanged={bumpAccess} />
              {/* For people who connect other apps and scripts: folded, except while a search shows them. */}
              <details className="settings-advanced" open={words.length > 0 || undefined}>
                <summary>{t('Advanced: connected apps, API keys and webhooks')}</summary>
                <ConnectedAppsSection toast={toast} />
                <KeysSection toast={toast} />
                <WebhooksSection toast={toast} />
              </details>
              <SecurityActivitySection tick={accessTick} />
              <YourDataSection hostPortalUrl={me.hostPortalUrl} toast={toast} onImported={reloadCore} />
              <HostingActivitySection />
            </>}
          </Fragment>)}
        </AccordionCtx.Provider>
        </div>
        <div className="settings-version">
          <Brand />
          {me.version && <div>{t('Version {version}', { version: me.version })}</div>}
          <div className="settings-version-links">
            <a className="text-link" href="https://docs.kinwall.family" target="_blank" rel="noopener">{t('Help & docs')}</a>
            <a className="text-link" href="https://github.com/JohnDuprey/kinwall" target="_blank" rel="noopener">{t('Source code')}</a>
            <a className="text-link" href="https://docs.kinwall.family/contributing/credits" target="_blank" rel="noopener">{t('Open-source credits')}</a>
          </div>
        </div>
      </div>
    </div>
  )
}

function EnableVillageForInvite({ onSaved, toast }: { onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const [busy, setBusy] = useState(false)
  const enable = async () => {
    setBusy(true)
    try {
      const current = await api.getSettings()
      if (!current.features.village) await api.updateSettings({ features: { ...current.features, village: true } })
      onSaved()
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not save settings'), true)
    } finally { setBusy(false) }
  }
  return <div className="field village-invite-receive">
    <p>{t('Turn on Village to use this invite.')}</p>
    <button type="button" className="btn btn-primary" disabled={busy} onClick={enable}>{t('Turn on Village')}</button>
  </div>
}

// Cards under a group heading (General tab) drop a heading level, so the outline reads group > card.
const HeadingLevel = createContext<2 | 3>(2)
function SettingsGroup({ title, sub: note, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <>
      <div className="settings-group-head"><h2 className="settings-group-title">{title}</h2><p className="settings-group-sub">{note}</p></div>
      <HeadingLevel.Provider value={3}>{children}</HeadingLevel.Provider>
    </>
  )
}

/** General's folding cards: which are open on this device, the search words, and the cards folded
 * during the current search. Other tabs fold only while a search shows them. */
const AccordionCtx = createContext<{ open: Set<string>; toggle: (key: string) => void; words: string[]; shut: Set<string> } | null>(null)

/** On long tabs, a chip per card at the top jumps to it (and focuses its title). Read
 * from the page, so it lists just the cards this device shows. */
function JumpChips({ panel }: { panel: React.RefObject<HTMLDivElement | null> }) {
  const [cards, setCards] = useState<{ id: string; title: string }[]>([])
  useEffect(() => { // not a layout effect: the panel (after this in the page) has its ref by now
    const el = panel.current
    if (!el) return
    const read = () => {
      const next = [...el.querySelectorAll<HTMLElement>('.settings-section > .settings-section-title[id]')].map(h => ({ id: h.id, title: h.textContent ?? '' }))
      setCards(c => JSON.stringify(c) === JSON.stringify(next) ? c : next)
    }
    read()
    const watch = new MutationObserver(read)
    watch.observe(el, { childList: true, subtree: true, characterData: true })
    return () => watch.disconnect()
  }, [panel])
  if (cards.length < 3) return null
  return (
    <nav className="chip-row settings-jump" aria-label={t('Jump to')}>
      {cards.map(c => {
        const label = jumpChipLabel(c.id, c.title)
        return <button key={c.id} type="button" className="chip" aria-describedby={label !== c.title ? c.id : undefined} onClick={() => {
          const h = document.getElementById(c.id)
          h?.closest('details')?.setAttribute('open', '')
          h?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
          h?.focus({ preventScroll: true })
        }}>{label}</button>
      })}
    </nav>
  )
}

/** Settings' search field, over every tab. Escape (or ✕) clears it; focus stays in the field. */
function SettingsSearch({ query, onChange }: { query: string; onChange: (q: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="field settings-search">
      <SearchIcon className="settings-search-icon" width={18} height={18} aria-hidden="true" />
      <input ref={input} type="search" aria-label={t('Search all settings')} placeholder={t('Search all settings')} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={query}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); onChange('') } }} />
      {query && <button type="button" className="icon-btn settings-search-clear" aria-label={t('Clear search')} onClick={() => { onChange(''); input.current?.focus() }}><XIcon width={18} height={18} /></button>}
    </div>
  )
}

/** A settings card. On General it folds: the title is a button, and `summary` (chips or a line)
 * stays in view while it's folded. `keywords` name settings kept in a sheet, so search finds them. */
function Section({ id, title, icon, summary, keywords, aliases, children }: { id?: string; title: string; icon?: React.ReactNode; summary?: ReactNode; keywords?: string[]; aliases?: string[]; children: React.ReactNode }) {
  const headingId = (id ?? title).toLowerCase().replace(/[^a-z0-9]+/g, '-') // an IDREF can't contain spaces
  const H = useContext(HeadingLevel) === 3 ? 'h3' : 'h2'
  const acc = useContext(AccordionCtx)
  // A card with one control (a lone Change or Add button) isn't worth folding: show it plain, and
  // fold it once it holds more (a preset added, say). Counted from the DOM, so it follows the
  // rows the device actually shows.
  const body = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(true)
  useLayoutEffect(() => {
    const el = body.current
    if (!acc || !el) return
    const count = () => setBusy(el.querySelectorAll('button, input, select, textarea, a[href]').length > 1)
    count()
    const watch = new MutationObserver(count)
    watch.observe(el, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [acc])
  if (acc) {
    const searching = acc.words.length > 0
    const folds = busy
    const open = !folds || (searching ? !acc.shut.has(headingId) : acc.open.has(headingId))
    // SEARCH_ALIASES (in data-keywords below) help a card match, but never show in "Inside:".
    const inside = searching ? (keywords ?? []).filter(k => matchesAll(acc.words, k)) : []
    return (
      <section className={folds ? `settings-section settings-acc${open ? ' open' : ''}` : 'settings-section'} id={id} aria-labelledby={`${headingId}-title`}
        data-acc={headingId} data-title={title} data-keywords={[...(keywords ?? []), ...(aliases ?? SEARCH_ALIASES[headingId] ?? [])].join(' · ')}>
        <H className="settings-section-title" id={`${headingId}-title`} tabIndex={-1}>
          {folds
            ? <button type="button" className="settings-acc-btn" aria-expanded={open} aria-controls={`${headingId}-body`} onClick={() => acc.toggle(headingId)}>
                {icon}<span className="settings-acc-name">{title}</span><ChevronDown className="settings-acc-chevron" width={18} height={18} aria-hidden="true" />
              </button>
            : <>{icon}{title}</>}
        </H>
        {!open && summary && <div className="settings-acc-summary">{summary}</div>}
        <div ref={body} className="settings-acc-body" id={`${headingId}-body`} hidden={!open}>
          {inside.length > 0 && <p className="settings-row-sub settings-acc-inside">{t('Inside: {list}', { list: inside.join(', ') })}</p>}
          {children}
        </div>
      </section>
    )
  }
  return (
    <section className="settings-section" id={id} aria-labelledby={`${headingId}-title`}>
      <H className="settings-section-title" id={`${headingId}-title`} tabIndex={-1}>{icon}{title}</H>
      {children}
    </section>
  )
}

/** Household, folded: one chip per setting, like the cards that open in a sheet. */
function householdChips(settings: Settings): Chip[] {
  const reminder = REMINDER_OPTIONS.find(o => o.value === (settings.defaultReminderMinutes[0] !== undefined ? String(settings.defaultReminderMinutes[0]) : 'none'))
  return [
    { icon: '🌐', label: languageName(pickLang({ family: settings.language })) },
    { icon: '💲', label: settings.currency ?? 'USD' },
    { icon: '🕒', label: settings.timezone ? tzCity(settings.timezone) : t('This device’s time zone') },
    { icon: '📅', label: settings.weekStart === 1 ? t('Week starts Monday') : t('Week starts Sunday') },
    { label: t('Clock: {format}', { format: tm(TIME_FORMATS.find(o => o.key === (settings.timeFormat ?? 'auto'))!.label).split(' (')[0] }) },
    ...(reminder ? [{ icon: '🔔', label: t('Reminder: {when}', { when: tm(reminder.label) }) }] : []),
  ]
}

/** Weather, folded: where the forecast is for and in which unit. */
function weatherChips(settings: Settings): Chip[] {
  if (!settings.location) return [{ icon: '📍', label: t('No location set') }]
  return [{ icon: '📍', label: settings.location.name }, { icon: '🌡️', label: settings.temperatureUnit === 'celsius' ? t('°C Celsius') : t('°F Fahrenheit') }]
}

function GeneralSection({ settings, onSaved, toast, isDisplay }: { settings: ReturnType<typeof useApp>['settings']; onSaved: () => void; toast: (m: string, persist?: boolean) => void; isDisplay: boolean }) {
  const save = async (patch: Partial<typeof settings>) => {
    try { await api.updateSettings(patch); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  return (
    <Section id="household" title={t('Household')} summary={<SummaryChips chips={householdChips(settings)} />}>
      <div className="settings-row">
        <div>
          <div className="settings-row-label">{t('Family name')}</div>
        </div>
        <input type="text" className="family-name-input" aria-label={t('Family name')} defaultValue={settings.familyName} onBlur={e => e.target.value !== settings.familyName && save({ familyName: e.target.value })} />
      </div>
      <div className="settings-row">
        <div>
          <label className="settings-row-label" htmlFor="family-language">{t('Language')}</label>
          <div className="settings-row-sub">{t('Walls and shared screens use it, and so does anyone who hasn\'t picked their own.')}</div>
        </div>
        <Choose hideLabel label={t('Language')} id="family-language" value={pickLang({ family: settings.language })} onChange={next => save({ language: pickLang({ family: next }) })} sheet
          options={LANGUAGES.map(l => ({ value: l.key, label: l.label, lang: l.key }))} />
      </div>
      <div className="settings-row">
        <div>
          <label className="settings-row-label" htmlFor="family-currency">{t('Currency')}</label>
          <div className="settings-row-sub">{t('For prices on restaurant menus.')}</div>
        </div>
        <Choose hideLabel label={t('Currency')} id="family-currency" value={settings.currency ?? 'USD'} onChange={next => save({ currency: next })} sheet
          options={currencies().map(c => ({ value: c.code, label: c.label }))} />
      </div>
      <div className="settings-row">
        <div className="settings-row-label">{t('Timezone')}</div>
        <TimezoneField value={settings.timezone ?? null} onChange={timezone => save({ timezone })} />
      </div>
      <div className="settings-row">
        <div className="settings-row-label">{t('Week starts on')}</div>
        <Choose hideLabel label={t('Week starts on')} value={settings.weekStart} onChange={next => save({ weekStart: next as 0 | 1 })}
          options={[
            { value: 0, label: t('Sunday') },
            { value: 1, label: t('Monday') },
          ]} />
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-row-label">{t('Time format')}</div>
          <div className="settings-row-sub">{t("Automatic follows each device's language and region. A device can pick its own.")}</div>
        </div>
        <Choose hideLabel label={t('Time format')} value={settings.timeFormat ?? 'auto'} onChange={next => save({ timeFormat: next as TimeFormat })}
          options={TIME_FORMATS.map(o => ({ value: o.key, label: tm(o.label) }))} />
      </div>
      {!isDisplay && (
        <div className="settings-row">
          <div>
            <div className="settings-row-label">{t('Default reminder')}</div>
            <div className="settings-row-sub">{t('Used for events with no reminder of their own.')}</div>
          </div>
          <Choose hideLabel label={t('Default reminder')} value={settings.defaultReminderMinutes[0] !== undefined ? String(settings.defaultReminderMinutes[0]) : 'none'} onChange={next => save({ defaultReminderMinutes: next === 'none' ? [] : [Number(next)] })} sheet
            options={REMINDER_OPTIONS.map(o => ({ value: o.value, label: tm(o.label) }))} />
        </div>
      )}
    </Section>
  )
}

/** Household feature switches (admin only: a display key can't change them). */
function FeaturesSection({ settings, onSaved, toast }: { settings: Settings; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const set = async (key: keyof Features) => {
    try { await api.updateSettings({ features: { ...settings.features, [key]: !settings.features[key] } }); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  const { healthDevice } = useApp()
  const rows = FEATURE_ROWS.filter(f => f.key !== 'trackersHealth' || healthDevice)
  const featureName = (f: typeof FEATURE_ROWS[number]) => f.group === 'Trackers' ? t('{name} tracker', { name: tm(f.label) }) : tm(f.label)
  const { summary, detail } = featuresSummary(rows.map(f => ({ label: featureName(f), on: settings.features[f.key] })))
  return (
    <SummarySection title={t('Features')} summary={summary} detail={detail ?? t("Turn off what your family doesn't use.")} keywords={rows.map(featureName)} aliases={healthDevice ? undefined : []}>
      <p className="settings-row-sub">{t("Turn off what your family doesn't use. It's hidden on every screen; nothing is deleted.")}</p>
      {rows.map((f, i) => (<Fragment key={f.key}>
        {rows[i - 1]?.section !== f.section && <h3 className="features-section">{f.section === 'Everyday' ? t('Everyday') : t('Nooks')}</h3>}
        {f.group && rows[i - 1]?.group !== f.group && <h4 className="features-group">{tm(f.group)}</h4>}
        <div className={f.group ? 'features-grouped' : undefined}><Switch checked={settings.features[f.key]} onChange={() => set(f.key)} label={<>{f.group && <span className="sr-only">{tm(f.group)}: </span>}{tm(f.label)}</>} id={`feature-${f.key}-label`} hint={tm(f.sub)} /></div>
        {f.key === 'trackersHealth' && settings.features.trackersHealth && <MedicationsToggle />}
        {f.key === 'newscast' && settings.features.newscast && <div className="features-grouped">
          <Switch checked={settings.questionOfTheDay !== false} id="question-label" label={t('Question of the day')} hint={t('One question for the whole family each day, at the top of Newscast. Kids’ suggestions wait for your OK.')}
            onChange={async () => { try { await api.updateSettings({ questionOfTheDay: settings.questionOfTheDay === false }); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) } }} />
          <Switch checked={settings.familyTrivia !== false} id="trivia-label" label={t('Family trivia')} hint={t('A question about the family’s own week: a book someone finished, a dinner you cooked. No scores.')}
            onChange={async () => { try { await api.updateSettings({ familyTrivia: settings.familyTrivia === false }); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) } }} />
        </div>}
      </Fragment>))}
      <h3 className="features-section">{t('Once a year')}</h3>
      <Switch checked={settings.wrappedEnabled !== false} id="wrapped-label" label={t('Kinwall Wrapped')}
        onChange={async () => { try { await api.updateSettings({ wrappedEnabled: settings.wrappedEnabled === false }); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) } }}
        hint={t('A look back at the family’s year, from December 20: a banner on the Board, a Newscast item and a link on each profile.')} />
    </SummarySection>
  )
}

/** A long section folded into a sheet, like Quotes & facts: a one-line summary here, the controls
 * in a sheet. The controls save as they change, so the sheet only needs Done. */
/** Selected settings as small read-only chips; one following the family is marked 🏠. */
function SummaryChips({ chips }: { chips: Chip[] }) {
  return (
    <ul className="chip-row summary-chips">
      {chips.map(c => (
        <li key={c.label} className={`chip chip-static${c.family ? ' chip-family' : ''}`}>
          {c.family && <span aria-label={t("Using the family's")} role="img">🏠</span>}
          {c.icon && <span aria-hidden="true">{c.icon}</span>}
          {tm(c.label)}
        </li>
      ))}
      {chips.some(c => c.family) && <li className="summary-legend" aria-hidden="true">{t("🏠 Using the family's")}</li>}
    </ul>
  )
}

function SummarySection({ id, title, icon, summary, detail, keywords, aliases, children, startOpen = false }: { id?: string; title: string; icon?: ReactNode; summary: string | Chip[]; detail?: string; keywords?: string[]; aliases?: string[]; children: ReactNode | ((close: () => void) => ReactNode); startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const brief = typeof summary === 'string' ? <div className="settings-row-label">{summary}</div> : <SummaryChips chips={summary} />
  return (
    <Section id={id} title={title} icon={icon} summary={brief} keywords={keywords} aliases={aliases}>
      <div className="settings-row">
        <div className="summary-body">
          {brief}
          {detail && <div className="settings-row-sub">{detail}</div>}
        </div>
        <div className="settings-inline-btns">
          <button className="btn btn-secondary" aria-label={t('Change {title}', { title: lang() === 'en' ? title.toLowerCase() : title })} aria-haspopup="dialog" onClick={() => setOpen(true)}>{t('Change')}</button>
        </div>
      </div>
      {open && (
        <Sheet title={title} onClose={() => setOpen(false)} actions={<button className="btn btn-primary btn-block" onClick={() => setOpen(false)}>{t('Done')}</button>}>
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </Sheet>
      )}
    </Section>
  )
}

/** The Board's quote card sources: a summary here, the choices in their own sheet. */
function TidbitsSection({ settings, onSaved, toast }: { settings: Settings; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Section id="quotes-facts" title={t('Quotes & facts')} summary={<div className="settings-row-sub">{tidbitSummary(settings.tidbits)}</div>} keywords={Object.values(SOURCE_TITLES).map(x => tm(x))}>
      <div className="settings-row">
        <div>
          <div className="settings-row-label">{t('On the Board')}</div>
          <div className="settings-row-sub">{tidbitSummary(settings.tidbits)}</div>
        </div>
        <div className="settings-inline-btns">
          <button className="btn btn-secondary" onClick={() => setOpen(true)}>{t('Change')}</button>
        </div>
      </div>
      {open && <TidbitsSheet value={settings.tidbits} onClose={() => setOpen(false)} onSave={async tidbits => {
        try { await api.updateSettings({ tidbits }); onSaved(); setOpen(false) } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
      }} />}
    </Section>
  )
}

function WeatherSection({ settings, onSaved, toast }: { settings: Settings; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const save = async (patch: Partial<Settings>) => {
    try { await api.updateSettings(patch); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  return <Section id="weather" title={t('Weather')} summary={<SummaryChips chips={weatherChips(settings)} />}><WeatherLocationRows settings={settings} save={save} toast={toast} /></Section>
}

/** Weather location for the snapshots. The server does the lookup (GET /api/geocode), so this
 * device never talks to the geocoder. */
function WeatherLocationRows({ settings, save, toast }: { settings: Settings; save: (p: Partial<Settings>) => Promise<void>; toast: (m: string, persist?: boolean) => void }) {
  const [editing, setEditing] = useState(false)
  const [q, setQ] = useState('')
  const [results, setResults] = useState<GeocodeResult[] | null>(null)
  const [busy, setBusy] = useState(false)
  const search = async () => {
    if (q.trim().length < 2) return
    setBusy(true)
    try {
      const r = await api.geocode(q.trim())
      setResults(r)
      announce(r.length ? tn(r.length, '{n} place found', '{n} places found') : t('No places found'))
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not search for places'), true) } finally { setBusy(false) }
  }
  const pick = async ({ label: _label, ...loc }: GeocodeResult) => {
    await save({ location: loc })
    setEditing(false); setResults(null); setQ('')
    announce(t('Weather location set to {place}', { place: _label }))
  }
  return (
    <>
      <div className="settings-row">
        <div>
          <div className="settings-row-label">{t('Weather location')}</div>
          <div className="settings-row-sub">{settings.location ? t("{place} — for the forecast in each person's day.", { place: settings.location.name }) : t("Set a town to add the forecast to each person's day.")}</div>
        </div>
        <div className="settings-inline-btns">
          {settings.location && !editing && <button className="btn btn-secondary" onClick={() => save({ location: null })}>{t('Remove')}</button>}
          <button className="btn btn-secondary" onClick={() => setEditing(v => !v)} aria-expanded={editing}>{editing ? t('Cancel') : settings.location ? t('Change') : t('Set')}</button>
        </div>
      </div>
      {editing && (
        <div className="weather-search">
          <div className="weather-search-row">
            <input type="search" aria-label={t('Town or city')} placeholder={t('Town or city')} value={q} autoFocus
              onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Enter' && search()} />
            <button className="btn btn-primary" onClick={search} disabled={busy || q.trim().length < 2}>{busy ? t('Searching…') : t('Search')}</button>
          </div>
          {results && (results.length === 0
            ? <p className="settings-row-sub">{t('No places match — try the nearest larger town.')}</p>
            : <ul className="weather-results">{results.map(r => <li key={`${r.lat},${r.lon}`}><button className="btn btn-secondary btn-block" onClick={() => pick(r)}>{r.label}</button></li>)}</ul>)}
          <p className="settings-row-sub">{t('Looked up and fetched by your Kinwall server from Open-Meteo; only the place name and its coordinates are sent.')}</p>
        </div>
      )}
      {settings.location && (
        <div className="settings-row">
          <div className="settings-row-label">{t('Temperature')}</div>
          <Choose hideLabel label={t('Temperature unit')} value={settings.temperatureUnit} onChange={next => save({ temperatureUnit: next as Settings['temperatureUnit'] })}
            options={[
              { value: 'fahrenheit', label: t('°F Fahrenheit') },
              { value: 'celsius', label: t('°C Celsius') },
            ]} />
        </div>
      )}
    </>
  )
}

const THEME_MODES: { key: ThemeMode; label: string }[] = [
  { key: 'light', label: msg('Light') }, { key: 'dark', label: msg('Dark') }, { key: 'auto', label: msg('Auto') }, { key: 'scheduled', label: msg('Scheduled') },
]
const TEXT_SCALES: { key: TextScale; label: string }[] = [
  { key: 's', label: msg('S') }, { key: 'm', label: msg('M') }, { key: 'l', label: msg('L') }, { key: 'xl', label: msg('XL') },
]
const TEXT_SCALE_NAMES: Record<TextScale, string> = { s: msg('Small'), m: msg('Medium'), l: msg('Large'), xl: msg('Extra large') }
const DENSITIES: { key: Density; label: string }[] = [
  { key: 'comfortable', label: msg('Comfortable') }, { key: 'compact', label: msg('Compact') },
]
// Icon-first is per device: the household setting (server) only knows comfortable/compact.
const DEVICE_DENSITIES: { key: DeviceDensity; label: string }[] = [...DENSITIES, { key: 'icons', label: msg('Icon-first') }]
const FONTS: { key: Typeface; label: string; desc: string }[] = [
  { key: 'default', label: msg('Default (Nunito)'), desc: msg("Rounded and friendly, Kinwall's own") },
  { key: 'hyperlegible', label: msg('Hyperlegible (Atkinson)'), desc: msg('Clear, distinct letters for low vision') },
  { key: 'dyslexia', label: msg('Dyslexia-friendly (Lexend)'), desc: msg('Wide, even spacing for easier reading') },
  { key: 'modern', label: msg('Modern (Figtree)'), desc: msg('Clean and geometric') },
  { key: 'playful', label: msg('Playful (Fredoka)'), desc: msg('Round and bubbly, fun for kids') },
  { key: 'storybook', label: msg('Storybook (Literata)'), desc: msg('A bookish serif, calm to read') },
  { key: 'handwritten', label: msg('Handwritten (Kalam)'), desc: msg('Like a note on the fridge') },
]
const fontName = (k: Typeface) => { const f = FONTS.find(x => x.key === k); return f && tm(f.label).split(' (')[0] }
/** FONTS in the current language, for the typeface picker. */
const fontOptions = () => FONTS.map(f => ({ ...f, label: tm(f.label), desc: tm(f.desc) }))
const TIME_FORMATS: { key: TimeFormat; label: string }[] = [
  { key: 'auto', label: msg('Automatic') },
  { key: '12', label: msg('12-hour (3:40 PM)') },
  { key: '24', label: msg('24-hour (15:40)') },
]

/** This device's look as chips: its own choices, and the family's (marked) for the rest. */
function deviceChips(settings: Settings, d: DeviceAppearance, parentPhone: boolean): Chip[] {
  const scheme = d.skin ?? settings.colorScheme
  const skin = scheme === 'seasonal' ? { emoji: '🗓️', name: t('Seasonal') } : findSkin(scheme, settings.customSchemes ?? [])
  return appearanceChips({
    scheme: { emoji: skin.emoji, name: 'id' in skin ? skinName(skin) : skin.name },
    custom: !!d.custom && Object.keys(d.custom).length > 0,
    mode: d.themeMode,
    textScale: TEXT_SCALE_NAMES[d.textScale ?? settings.textScale],
    density: DEVICE_DENSITIES.find(o => o.key === effectiveDensity(settings, d, parentPhone))?.label ?? '',
    typeface: fontName(d.font ?? settings.typeface ?? 'default') ?? 'Default',
    timeFormat: resolveHour12(settings.timeFormat, d.timeFormat) ? t('12-hour') : t('24-hour'),
    lowStim: d.lowStim,
  }, { scheme: !!d.skin, mode: !!d.themeMode, textScale: !!d.textScale, density: !!d.density || effectiveDensity(settings, d, parentPhone) !== effectiveDensity(settings, d), typeface: !!d.font, timeFormat: !!d.timeFormat })
}

/** Appearance for the family, folded: the family's look as chips (deviceChips with no device choices). */
function familyAppearanceChips(settings: Settings): Chip[] {
  const skin = settings.colorScheme === 'seasonal' ? { emoji: '🗓️', name: t('Seasonal') } : findSkin(settings.colorScheme, settings.customSchemes ?? [])
  return appearanceChips({
    scheme: { emoji: skin.emoji, name: 'id' in skin ? skinName(skin) : skin.name },
    mode: settings.themeMode,
    textScale: tm(TEXT_SCALE_NAMES[settings.textScale]),
    density: tm(DENSITIES.find(o => o.key === settings.density)?.label ?? ''),
    typeface: fontName(settings.typeface ?? 'default') ?? 'Default',
  }, null)
}

function AppearanceSection({ settings, onSaved, toast }: { settings: Settings; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const device = useDeviceAppearance()
  const overridden = deviceChips(settings, device, useApp().parentPhone).filter(c => !c.family)
  const save = async (patch: Partial<Settings>) => {
    try { await api.updateSettings(patch); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  return (
    <Section id="appearance" title={t('Appearance for the family')} icon={<PaletteIcon width={16} height={16} />} keywords={THEME_WORDS.map(x => tm(x))} summary={<SummaryChips chips={familyAppearanceChips(settings)} />}>
      <p className="settings-row-sub" style={{ margin: '10px 2px 0' }}>
        {t('For the whole family.')}{overridden.length > 0 && <> {t('This device changes some of it for itself, under Appearance on this device.')}</>}
      </p>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <div className="device-pref-row">
          <span>{t('Mode')}</span>
          <Choose hideLabel label={t('Mode')} value={settings.themeMode} onChange={next => save({ themeMode: next as ThemeMode })}
            options={THEME_MODES.map(o => ({ value: o.key, label: tm(o.label) }))} />
        </div>
        {settings.themeMode === 'scheduled' && <>
          <div className="device-pref-row">
            <span>{t('Dark hours')}</span>
            <Choose hideLabel label={t('Dark hours')} value={settings.darkWithNight ? 'night' : ''} onChange={next => save({ darkWithNight: !!next })}
              options={[
                { value: 'night', label: t('Same as night') },
                { value: '', label: t('Their own times') },
              ]} />
          </div>
          {settings.darkWithNight
            ? <div className="settings-row-sub">{settings.quietFrom && settings.quietTo ? t('Dark {from}–{to}, the night hours set under Night.', { from: formatTime(settings.darkFrom), to: formatTime(settings.darkTo) }) : t("Night hours are off, so it's dark {from}–{to}.", { from: formatTime(settings.darkFrom), to: formatTime(settings.darkTo) })}</div>
            : <div className="row-2" style={{ marginTop: 4 }}>
              <div className="field" style={{ margin: 0 }}><label>{t('Dark from')}</label><input type="time" value={settings.darkFrom} onChange={e => save({ darkFrom: e.target.value })} /></div>
              <div className="field" style={{ margin: 0 }}><label>{t('Dark to')}</label><input type="time" value={settings.darkTo} onChange={e => save({ darkTo: e.target.value })} /></div>
            </div>}
        </>}
      </div>
      <ColorControls
        scheme={settings.colorScheme}
        onScheme={id => { if (id) save({ colorScheme: id }) }}
        household={settings} device={{}} saveSettings={save}
        legacy={{ ...(settings.customColors ?? {}), ...(settings.accent.toUpperCase() !== DEFAULT_ACCENT ? { accent: settings.accent } : {}) }}
        legacyBackgrounds={{ light: settings.backgroundLight, dark: settings.backgroundDark }}
        legacyClear={{ customColors: null, accent: DEFAULT_ACCENT, backgroundLight: 'warm', backgroundDark: 'cocoa' }}
        resetLabel={t('Reset colors to Peacock')}
        onReset={() => save({ colorScheme: DEFAULT_SKIN_ID, customColors: null, accent: DEFAULT_ACCENT, backgroundLight: 'warm', backgroundDark: 'cocoa' })}
      />
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <TypefaceRow options={fontOptions()} value={settings.typeface ?? 'default'} onPick={key => { if (key) { save({ typeface: key }); announce(t('{name} typeface', { name: fontName(key) ?? '' })) } }} />
        <div className="device-pref-row">
          <span>{t('Text size')}</span>
          <Choose hideLabel label={t('Text size')} value={settings.textScale} onChange={next => save({ textScale: next as TextScale })} sheet
            options={TEXT_SCALES.map(o => ({ value: o.key, label: tm(TEXT_SCALE_NAMES[o.key]) }))} />
        </div>
        <div className="device-pref-row">
          <span>{t('Density')}</span>
          <Choose hideLabel label={t('Density')} value={settings.density} onChange={next => save({ density: next as Density })}
            options={DENSITIES.map(o => ({ value: o.key, label: tm(o.label) }))} />
        </div>
        <div className="settings-row-sub">{t("Comfortable is roomy, made to read across the room. Compact fits more on every screen: tighter spacing, smaller choice buttons and shorter forms. A parent's phone is compact unless it picks otherwise. Icon-first is set per device, under Appearance on this device.")}</div>
      </div>
    </Section>
  )
}

/** "PIN to wake at night": set or changed here (asked twice), removed under More…, which
 * is also the way out of a forgotten PIN. Only ever sent to the server, never stored here. */
function QuietPinRow({ settings, onSaved, toast }: { settings: Settings; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const dialog = useDialog()
  const setPin = async () => {
    const pin = await dialog.prompt({ title: settings.quietPin ? t('Change PIN') : t('Set a PIN'), label: t('New PIN (4 to 8 digits)'), type: 'pin', confirmLabel: t('Next'), validate: v => PIN_RE.test(v) ? null : t('Use 4 to 8 digits.') })
    if (!pin) return
    const again = await dialog.prompt({ title: settings.quietPin ? t('Change PIN') : t('Set a PIN'), label: t('Enter it again'), type: 'pin', confirmLabel: t('Save'), validate: v => v === pin ? null : t("The PINs don't match.") })
    if (!again) return
    try { await api.setQuietPin(pin); onSaved(); toast(t('PIN saved')) } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save the PIN'), true) }
  }
  const more = async (v: string) => {
    if (v !== 'remove' || !await dialog.confirm({ title: t('Remove the PIN?'), body: t('A tap will wake wall screens at night again.'), confirmLabel: t('Remove'), danger: true })) return
    try { await api.removeQuietPin(); onSaved(); toast(t('PIN removed')) } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not remove the PIN'), true) }
  }
  return (
    <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div className="settings-row-label">{settings.quietPin ? t('PIN to wake at night: on') : t('PIN to wake at night')}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-secondary" style={{ flex: 1 }} onClick={setPin}>{settings.quietPin ? t('Change PIN') : t('Set PIN')}</button>
      </div>
      <div className="settings-row-sub">{t("A wall screen asks for it before waking during night hours, so little ones can't turn the wall on at night. Forgot it? Remove it here on any parent device.")}</div>
      {settings.quietPin && <button type="button" className="link-btn link-danger" onClick={() => more('remove')}>{t('Remove PIN')}</button>}
    </div>
  )
}

/** Household chore rules: late credit, streak grace and whether the leaderboard shows at all. */
/** When each meal usually is: a meal without its own time goes on the calendar then. */
function MealSettingsSection({ settings, onSaved, toast, readOnly = false }: { settings: Settings; onSaved: () => void; toast: (m: string, persist?: boolean) => void; readOnly?: boolean }) {
  const save = async (slot: keyof Settings['mealTimes'], value: string) => {
    if (!value || value === settings.mealTimes[slot]) return
    if (readOnly) return
    try { await api.updateSettings({ mealTimes: { ...settings.mealTimes, [slot]: value } }); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  return (
    <Section id="meals" title={t('Meals')} keywords={[t('Meal times')]}>
      <p className="settings-row-sub">{t('Usual meal times. A meal without its own time goes on the calendar at these.')}</p>
      {readOnly && <p className="settings-row-sub">{t('Only a parent device can change these times.')}</p>}
      {(['breakfast', 'brunch', 'lunch', 'dinner', 'snack'] as const).map(slot => (
        <div className="settings-row" key={slot}>
          <div className="settings-row-label">{{ breakfast: t('Breakfast'), brunch: t('Brunch'), lunch: t('Lunch'), dinner: t('Dinner'), snack: t('Snack') }[slot]}</div>
          <input type="time" aria-label={{ breakfast: t('Usual breakfast time'), brunch: t('Usual brunch time'), lunch: t('Usual lunch time'), dinner: t('Usual dinner time'), snack: t('Usual snack time') }[slot]} defaultValue={settings.mealTimes[slot]} disabled={readOnly} onBlur={e => void save(slot, e.target.value)} />
        </div>
      ))}
      <div className="settings-row">
        <div><div className="settings-row-label">{t('Cook meal kits within')}</div><p className="settings-row-sub">{t('Days from arrival to the cook-by date.')}</p></div>
        <Choose label={t('Cook meal kits within')} hideLabel value={String(settings.mealKitDays ?? 7)} disabled={readOnly}
          options={Array.from({ length: 14 }, (_, i) => ({ value: String(i + 1), label: tn(i + 1, '{n} day', '{n} days') }))}
          onChange={value => { void api.updateSettings({ mealKitDays: Number(value) }).then(onSaved).catch(e => toast(e instanceof ApiError ? e.message : t('Could not save settings'), true)) }} />
      </div>
      <Switch checked={!!settings.stepAmounts} disabled={readOnly} id="step-amounts-label" label={t('Show amounts in recipe steps')} hint={t('Each step says how much of each ingredient to add, for the servings you picked.')}
        onChange={() => { void api.updateSettings({ stepAmounts: !settings.stepAmounts }).then(onSaved).catch(e => toast(e instanceof ApiError ? e.message : t('Could not save settings'), true)) }} />
    </Section>
  )
}

/** Each list type's default store: Shop on a list of that type starts there, and it's first in the store pickers. */
function ShoppingSettingsSection({ settings, onSaved, toast }: { settings: Settings; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const [stores, setStores] = useState<Record<'groceries' | 'shopping', string[]>>({ groceries: [], shopping: [] })
  useEffect(() => { api.getListStores().then(setStores).catch(() => {}) }, [])
  const rows = [
    { key: 'defaultGroceryStore', catalog: 'groceries', label: msg('Default grocery store'), sub: msg('Shop on a grocery list starts here.') },
    { key: 'defaultShoppingStore', catalog: 'shopping', label: msg('Default store for other shopping lists'), sub: msg('Shop on any other shopping list starts here.') },
  ] as const
  const save = async (patch: Partial<Settings>) => {
    try { await api.updateSettings(patch); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  return (
    <Section title={t('Shopping')} keywords={[t('Pantry')]}>
      {rows.map(r => {
        const value = settings[r.key] ?? ''
        const options = [...new Set([...stores[r.catalog], ...(value ? [value] : [])])]
        return (
          <div className="settings-row" key={r.key}>
            <div>
              <div className="settings-row-label">{tm(r.label)}</div>
              <div className="settings-row-sub">{options.length ? tm(r.sub) : t('Pick a store on an item first.')}</div>
            </div>
            <Choose hideLabel label={tm(r.label)} value={value} disabled={!options.length} onChange={next => save({ [r.key]: next || null })} sheet
              options={[
                { value: '', label: t('None') },
                ...options.map(st => ({ value: st, label: st })),
              ]} />
          </div>
        )
      })}
      <div className="settings-row">
        <div>
          <div className="settings-row-label">{t('Clear ticked items after')}</div>
          <div className="settings-row-sub">{t('Ticked items leave grocery and shopping lists after this long. Kinwall still remembers their stores and aisles.')}</div>
        </div>
        <Choose hideLabel label={t('Clear ticked items after')} value={settings.clearCheckedAfterDays} onChange={next => save({ clearCheckedAfterDays: next })}
          options={[...new Set([1, 2, 3, 7, 14, 30, settings.clearCheckedAfterDays])].sort((a, b) => a - b).map(n => ({ value: n, label: tn(n, '{n} day', '{n} days') }))} />
      </div>
      <Switch checked={settings.pantryAtCheckout !== false} onChange={() => save({ pantryAtCheckout: settings.pantryAtCheckout === false })} label={t('Offer to put groceries in the pantry at checkout')} id="pantry-at-checkout-label"
        hint={t('After you clear ticked items on a grocery list, asks which go on your pantry list. Each store can have its own choice in Stores & departments; this is for the rest, and for shopping with no store picked.')} />
    </Section>
  )
}

function ChoreSettingsSection({ settings, onSaved, toast }: { settings: Settings; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const save = async (patch: Partial<Settings>) => {
    try { await api.updateSettings(patch); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  return (
    <Section id="chores" title={t('Chores')}>
      <div className="settings-row">
        <div>
          <div className="settings-row-label">{t('Late completion credit')}</div>
          <div className="settings-row-sub">{t('Chores ticked off for a past day earn this share of their points.')}</div>
        </div>
        <Choose hideLabel label={t('Late completion credit')} value={settings.lateCompletionCredit} onChange={next => save({ lateCompletionCredit: next })}
          options={[0, 25, 50, 75, 100].map(p => ({ value: p, label: `${p}%` }))} />
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-row-label">{t('Streak grace days')}</div>
          <div className="settings-row-sub">{t('A streak survives this many missed days in any week.')}</div>
        </div>
        <Choose hideLabel label={t('Streak grace days')} value={settings.streakGraceDays} onChange={next => save({ streakGraceDays: next })}
          options={[0, 1, 2, 3].map(n => ({ value: n, label: n === 0 ? t('None') : tn(n, '{n} day', '{n} days') }))} />
      </div>
      <Switch checked={settings.togetherGoal.on} onChange={() => save({ togetherGoal: { ...settings.togetherGoal, on: !settings.togetherGoal.on } })} label={t('Together goal')} id="together-goal-label" hint={t('One goal a week for the whole family. Everyone’s chores count toward it, and nobody is ranked.')} />
      {settings.togetherGoal.on && <>
        <div className="settings-row">
          <div className="settings-row-label">{t('Chores a week')}</div>
          <Choose hideLabel label={t('Chores a week')} value={settings.togetherGoal.chores} onChange={next => save({ togetherGoal: { ...settings.togetherGoal, chores: next } })}
            options={[...new Set([10, 20, 30, 40, 50, 75, 100, settings.togetherGoal.chores])].sort((a, b) => a - b).map(n => ({ value: n, label: String(n) }))} />
        </div>
        <div className="field">
          <label htmlFor="together-reward">{t('When we get there')}</label>
          <input id="together-reward" type="text" maxLength={80} placeholder={t('Pizza and a movie')} defaultValue={settings.togetherGoal.reward ?? ''}
            onBlur={e => { const reward = e.target.value.trim() || null; if (reward !== settings.togetherGoal.reward) save({ togetherGoal: { ...settings.togetherGoal, reward } }) }} />
        </div>
      </>}
      <Switch checked={settings.personalBest} onChange={() => save({ personalBest: !settings.personalBest })} label={t('Personal best')} id="personal-best-label" hint={t('Each person sees their chores this week beside their own best week, never anyone else’s.')} />
      <Switch checked={settings.leaderboardEnabled} onChange={() => save({ leaderboardEnabled: !settings.leaderboardEnabled })} label={t('Show leaderboard')} id="leaderboard-label" />
      <Switch checked={settings.kidChoreSuggestions} onChange={() => save({ kidChoreSuggestions: !settings.kidChoreSuggestions })} label={t('Kids can suggest chores')} id="kid-suggest-label" hint={t("Kids add their own chore ideas and say what they think they're worth. Nothing counts until you say yes.")} />
      <Switch checked={settings.rewardsEnabled} onChange={() => save({ rewardsEnabled: !settings.rewardsEnabled })} label={t('Rewards')} id="rewards-label" hint={t('Kids spend points on rewards you set, with your OK.')} />
      <Switch checked={settings.stickersEnabled} onChange={() => save({ stickersEnabled: !settings.stickersEnabled })} label={t('Sticker shop')} id="sticker-shop-label" />
      {settings.stickersEnabled && (
        <div className="settings-row">
          <div>
            <div className="settings-row-label">{t('Sticker prices')}</div>
            <div className="settings-row-sub">{t('Kids spend chore points on sticker packs in Activities → Sticker book.')}</div>
          </div>
          <Choose hideLabel label={t('Sticker prices')} value={settings.stickerPriceScale} onChange={next => save({ stickerPriceScale: next })}
          options={[...new Set([0, 50, 100, 150, settings.stickerPriceScale])].sort((a, b) => a - b).map(p => ({ value: p, label: p === 0 ? t('Free') : `${p}%` }))} />
        </div>
      )}
    </Section>
  )
}


function pushSupported(): boolean {
  return appNativePush() || 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

// iOS Safari (not yet added to the Home Screen) can't do push at all - detect that specifically
// so the message tells the user the actual fix instead of a generic "not supported".
function iosNeedsHomeScreen(): boolean {
  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) && !(window as any).MSStream
  const isStandalone = (navigator as any).standalone === true || window.matchMedia('(display-mode: standalone)').matches
  return isIos && !isStandalone
}

function urlBase64ToUint8Array(base64url: string): Uint8Array {
  const padded = base64url + '='.repeat((4 - (base64url.length % 4)) % 4)
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}

const DEFAULT_PUSH_PREFS = { eventReminders: true, dailySummary: false, summaryTime: '07:30', morningCheckIn: false, morningCheckInTime: '07:30', choreNudge: false, choreNudgeAnyone: false, choreNudgeTime: '08:00', newChores: false, listUpdates: false, sharedRecipes: true, schoolReminders: true, outingReminders: true, upkeepReminders: true, occasionReminders: true, medicationNames: false, weeklyRecap: false }

function AnyoneChoreReminder({ on, change }: { on: boolean; change: (on: boolean) => void }) {
  return <Switch checked={on} onChange={() => change(!on)} label={t('Include Anyone chores')} id="push-anyone-label" hint={t('Remind me about shared chores anyone can do.')} />
}

/** "This display" → Notifications: subscribe/unsubscribe this device, and its own reminder/
 * summary/nudge/list-update preferences. Works for any key scope (display or admin) - it's
 * per-device, not a household setting. */

/** Why this app's push notifications are off, in words a family can act on. */
function pushOffReason(problem: ReturnType<typeof appPushProblem>): string {
  if (problem === 'address') return t("Push notifications need this server's Public URL. A grown-up can set it in Settings → Calendars → Calendar providers. Until then, this phone's own reminders stay on.")
  if (problem === 'device') return t("This phone couldn't be verified for push notifications, so its own reminders stay on. Kinwall needs to come from the app store, on a phone that isn't rooted or jailbroken.")
  if (problem === 'server') return t("The server didn't accept this phone for push notifications, so its own reminders stay on. Whoever runs your Kinwall server can check its log for the reason.")
  return t('This server has not enabled push delivery for this app yet. Local reminders remain on.')
}
function NotificationsSection({ toast }: { toast: (m: string, persist?: boolean) => void }) {
  // iPhone app: whether Live Activities are on (the app updates window.kinwallNative when it comes back).
  const [liveActivities, setLiveActivities] = useState(appLiveActivities)
  useEffect(() => {
    const on = () => setLiveActivities(appLiveActivities())
    window.addEventListener('kinwallnative', on)
    return () => window.removeEventListener('kinwallnative', on)
  }, [])
  const { members, settings, parentDevice, meMemberId } = useApp()
  // A kid's own device follows only them (the server holds to that), so there's nobody to pick.
  const kid = !parentDevice && meMemberId ? members.find(m => m.id === meMemberId) : undefined // (a grown-up's everyday device too)
  const [appNames, setAppNames] = useState(appMedicineNames) // in the app: this device's own choice (no push subscription)
  const [kidDoses, setKidDoses] = useState(appKidDoses)
  const [anyoneChores, setAnyoneChores] = useState(appChoreNudgeAnyone)
  useEffect(() => {
    const update = () => setAnyoneChores(appChoreNudgeAnyone())
    window.addEventListener('kinwallnative', update)
    return () => window.removeEventListener('kinwallnative', update)
  }, [])
  const grownUpPhone = parentDevice && !!members.find(m => m.id === meMemberId && m.grownUp) // a grown-up's own full-access phone
  const [sub, setSub] = useState<PushSubscription | null | undefined>(undefined) // undefined = still checking
  const [busy, setBusy] = useState(false)

  const reconcile = async () => {
    let storedId: string | null = null
    try { storedId = localStorage.getItem(PUSH_SUB_ID_KEY) } catch { /* storage blocked */ }
    if (!storedId) { setSub(null); return }
    try {
      if (!appNativePush()) {
        const reg = await navigator.serviceWorker.ready
        const existing = await reg.pushManager.getSubscription()
        if (!existing) { localStorage.removeItem(PUSH_SUB_ID_KEY); setSub(null); return }
      }
      const mine = await api.getPushSubscriptions()
      setSub(mine.find(s => s.id === storedId) ?? null)
    } catch {
      setSub(null)
    }
  }
  useEffect(() => {
    const update = () => { if (pushSupported()) reconcile() }
    update(); window.addEventListener('kinwallnative', update)
    return () => window.removeEventListener('kinwallnative', update)
  }, [])

  const turnOn = async () => {
    setBusy(true)
    try {
      if (appNativePush()) { setAppPushEnabled(true); return }
      const perm = await Notification.requestPermission() // must run from this tap
      if (perm !== 'granted') { toast(t('Notifications permission was not granted'), true); return }
      const { publicKey } = await api.getVapidPublicKey()
      const reg = await navigator.serviceWorker.ready
      const pushSub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource })
      const created = await api.subscribePush({ subscription: pushSub.toJSON() as PushSubscriptionJSON, deviceName: navigator.platform || t('This device') })
      localStorage.setItem(PUSH_SUB_ID_KEY, created.id)
      setSub(created)
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not turn on notifications'), true)
    } finally {
      setBusy(false)
    }
  }

  const turnOff = async () => {
    setBusy(true)
    if (appNativePush()) {
      try {
        if (sub) await api.deletePushSubscription(sub.id)
        setAppPushEnabled(false); setSub(null)
      } catch { toast(t('Could not turn off notifications. Try again when connected.'), true) }
      finally { setBusy(false) }
      return
    }
    try {
      const reg = await navigator.serviceWorker.ready
      const existing = await reg.pushManager.getSubscription()
      if (existing) await existing.unsubscribe()
      if (sub) await api.deletePushSubscription(sub.id)
    } catch { /* best effort - clear locally regardless */ } finally {
      try { localStorage.removeItem(PUSH_SUB_ID_KEY) } catch { /* storage blocked */ }
      setSub(null)
      setBusy(false)
    }
  }

  const savePrefs = async (patch: Partial<PushSubscription['prefs']>) => {
    if (!sub) return
    try {
      const updated = await api.updatePushSubscription(sub.id, { prefs: patch })
      setSub(updated)
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save'), true) }
  }
  const saveMembers = async (memberIds: string[]) => {
    if (!sub) return
    try { setSub(await api.updatePushSubscription(sub.id, { memberIds })) } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save'), true) }
  }
  const sendTest = async () => {
    if (!sub) return
    try { const result = await api.testPush(sub.id); if (!result.ok) throw new Error('push delivery failed'); toast(t('Test notification sent')) } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not send test'), true) }
  }

  const liveLine = liveActivitiesLine(liveActivities, appPlatform() ?? 'ios')
  const nativeDetails = <>
        {liveLine && <p className="settings-row-sub">{liveLine}</p>}
        {settings.medications && <Switch checked={appNames} onChange={() => { setAppMedicineNames(!appNames); setAppNames(!appNames) }} label={t('Show medicine names on this device')} id="app-med-names-label" hint={t('Off: a due dose says “Leo’s medicine”. It shows on the lock screen.')} />}
        {settings.medications && grownUpPhone && <Switch checked={kidDoses} onChange={() => { setAppKidDoses(!kidDoses); setKidDoses(!kidDoses) }} label={t("Show the kids' doses on this phone")} id="app-kid-doses-label" hint={t("A kid's dose that's due shows on the lock screen too, like “Leo · 8:00 AM medicine”, with Taken and Snooze. Snooze is for this phone only.")} />}
        {settings.medications && appNotificationSettings() && <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <button className="btn btn-secondary" onClick={() => openAppNotificationSettings('medicine')}>{t('Let medicine reminders through Do Not Disturb')}</button>
          <div className="settings-row-sub">{t("Opens Android's settings for Kinwall's Medicine notifications. Turn on Override Do Not Disturb.")}</div>
        </div>}
  </>
  if (inNativeApp() && !appNativePush()) {
    return <Section id="notifications" title={t('Notifications')} icon={<BellIcon width={16} height={16} />}>
      {nightHoldNote(settings) && <p className="settings-row-sub">{nightHoldNote(settings)}</p>}
      <p className="settings-row-sub">{t("The Kinwall app reminds you about events on this device, at each event's reminder times. To turn them off, go to the device's Settings → Notifications → Kinwall. Daily summaries and list updates still arrive in the bell at the top. Chore reminders are scheduled on this device when enabled.")}</p>
      {settings.features.chores && anyoneChores !== null && <>
        <p>{t('Chore reminder')}</p>
        <AnyoneChoreReminder on={anyoneChores} change={setAppChoreNudgeAnyone} />
        <p className="settings-row-sub">{appPlatform() === 'android' ? t('Turn on the Chores notification channel in Android Settings to receive the daily reminder at 8:00 AM.') : t('Turn on Chore reminder in iPhone Settings → Kinwall and choose a time.')}</p>
      </>}
      {nativeDetails}
    </Section>
  }
  if (!pushSupported()) {
    return (
      <Section id="notifications" title={t('Notifications')} icon={<BellIcon width={16} height={16} />}>
        <p className="settings-row-sub">
          {iosNeedsHomeScreen()
            ? t('Add Kinwall to your Home Screen first (Share → Add to Home Screen) — iPhone only supports notifications for installed apps, on iOS 16.4 or later.')
            : t("This browser doesn't support push notifications.")}
        </p>
      </Section>
    )
  }

  const prefs = sub?.prefs ?? DEFAULT_PUSH_PREFS
  const checkInOwner = members.find(m => m.id === meMemberId)
  const morningCheckInAvailable = settings.features.checkIns && checkInOwner?.tempCheck?.on && (checkInOwner.tempCheck.sleep || checkInOwner.tempCheck.feelings || checkInOwner.tempCheck.goal)

  return (
    <Section id="notifications" title={t('Notifications')} icon={<BellIcon width={16} height={16} />}>
      {sub?.encrypted && <div className="chip-row" style={{ paddingBlock: 'var(--gap)' }}><span className="chip chip-static">{t('Encrypted')}</span></div>}
      {appNativePush() && <>
        <p className="settings-row-sub">{t('Event reminders are scheduled on this device. Family messages and the reminders you choose below arrive through push notifications.')}</p>
        {sub && !appPushReady() && <p className="settings-row-sub">{pushOffReason(appPushProblem())}</p>}
        {nativeDetails}
      </>}
      {sub && nightHoldNote(settings) && <p className="settings-row-sub" style={{ margin: '10px 2px 0' }}>{nightHoldNote(settings)}</p>}
      {sub === undefined ? (
        <div className="settings-row-sub">{t('Checking…')}</div>
      ) : !sub ? (
        <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <button className="btn btn-primary" onClick={turnOn} disabled={busy}>{t('Turn on notifications')}</button>
        </div>
      ) : (
        <>
          {!appNativePush() && <Switch checked={prefs.eventReminders} onChange={() => savePrefs({ eventReminders: !prefs.eventReminders })} label={t('Event reminders')} />}
          <div className="settings-row">
            <div style={{ flex: 1 }}><Switch checked={prefs.dailySummary} onChange={() => savePrefs({ dailySummary: !prefs.dailySummary })} label={t('Daily summary')} /></div>
            {prefs.dailySummary && <input type="time" aria-label={t('Daily summary time')} value={prefs.summaryTime} onChange={e => savePrefs({ summaryTime: e.target.value })} />}
          </div>
          {morningCheckInAvailable && <>
            <div className="settings-row">
              <div style={{ flex: 1 }}><Switch checked={!!prefs.morningCheckIn} onChange={() => savePrefs({ morningCheckIn: !prefs.morningCheckIn })} label={t('Morning check-in reminder')} id="push-morning-label" hint={t('On this device, in the family’s time zone. Skipped once you start today’s check-in. Waits for night hours to end, until noon.')} /></div>
              {prefs.morningCheckIn && <input type="time" max="11:59" aria-label={t('Morning check-in time')} value={prefs.morningCheckInTime ?? '07:30'} onChange={e => { if (e.target.value && e.target.value < '12:00') savePrefs({ morningCheckInTime: e.target.value }) }} />}
            </div>

          </>}
          {settings.features.chores && <div className="settings-row">
            <div style={{ flex: 1 }}><Switch checked={prefs.choreNudge} onChange={() => savePrefs({ choreNudge: !prefs.choreNudge })} label={t('Chore reminder')} /></div>
            {prefs.choreNudge && <input type="time" aria-label={t('Chore reminder time')} value={prefs.choreNudgeTime} onChange={e => savePrefs({ choreNudgeTime: e.target.value })} />}
          </div>}
          {settings.features.chores && prefs.choreNudge && <AnyoneChoreReminder on={prefs.choreNudgeAnyone === true} change={on => savePrefs({ choreNudgeAnyone: on })} />}
          {settings.features.chores && <Switch checked={prefs.newChores === true} onChange={() => savePrefs({ newChores: !prefs.newChores })} label={t('New chores')} id="push-new-chores-label" hint={t('When a chore is added for the people you follow or Anyone. Skips chores you add yourself.')} />}
          {settings.features.lists && <Switch checked={prefs.listUpdates} onChange={() => savePrefs({ listUpdates: !prefs.listUpdates })} label={t('List updates')} />}
          {settings.features.meals && <Switch checked={prefs.sharedRecipes !== false} onChange={() => savePrefs({ sharedRecipes: prefs.sharedRecipes === false })} label={t('Recipes sent to you')} id="push-recipes-label" hint={t('When someone in the family sends you a recipe.')} />}
          {settings.features.school && <Switch checked={prefs.schoolReminders !== false} onChange={() => savePrefs({ schoolReminders: prefs.schoolReminders === false })} label={t('School reminders')} id="push-school-label" hint={t('Before the bus and before a school drop-off or pickup, on school days.')} />}
          {settings.features.outings !== false && <Switch checked={prefs.outingReminders !== false} onChange={() => savePrefs({ outingReminders: prefs.outingReminders === false })} label={t('Outing reminders')} id="push-outings-label" hint={t('A week and a day before outings someone ⭐, ticket dates, and last chances.')} />}
          {settings.features.upkeep !== false && <Switch checked={prefs.upkeepReminders !== false} onChange={() => savePrefs({ upkeepReminders: prefs.upkeepReminders === false })} label={t('Home upkeep')} id="push-upkeep-label" hint={t('Jobs coming up, due today and late, and warranties about to end.')} />}
          {parentDevice && settings.features.lists && <Switch checked={prefs.occasionReminders !== false} onChange={() => savePrefs({ occasionReminders: prefs.occasionReminders === false })} label={t('Food set aside')} id="push-occasions-label" hint={t('On the last day of an occasion, what’s still left to eat.')} />}
          {parentDevice && settings.features.newscast !== false && <Switch checked={prefs.weeklyRecap === true} onChange={() => savePrefs({ weeklyRecap: !prefs.weeklyRecap })} label={t('Our week')} id="push-our-week-label" hint={t('A short recap of the family’s week, once a week on its first morning.')} />}
          {settings.medications && <Switch checked={prefs.medicationNames} onChange={() => savePrefs({ medicationNames: !prefs.medicationNames })} label={t('Show medicine names in notifications on this device')} id="push-med-names-label" hint={t('Off: “Time for Leo’s medicine”. Notification text passes through Apple or Google and shows on the lock screen.')} />}
          {kid
            ? <p className="settings-row-sub" style={{ margin: '10px 2px 0' }}>{t('For {name} and the whole family.', { name: kid.name })}</p>
            : <MemberPicker members={members} selected={sub.memberIds} onChange={saveMembers} label={t('Which family members?')} noneLabel={everyoneWord(members)} />}
          <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
            <button className="btn btn-secondary" onClick={sendTest}>{t('Send test')}</button>
            <button className="btn btn-danger" onClick={turnOff} disabled={busy}>{t('Turn off')}</button>
          </div>
        </>
      )}
    </Section>
  )
}

// Admin Access tab: subscribed devices (read-only list + remove) and a "send a message now" form.
function NotificationDevicesSection({ toast }: { toast: (m: string, persist?: boolean) => void }) {
  const { settings } = useApp()
  const dialog = useDialog()
  const [subs, setSubs] = useState<PushSubscription[]>([])
  const load = () => { api.getPushSubscriptions().then(setSubs).catch(() => {}) }
  useEffect(load, [])

  const remove = async (s: PushSubscription) => {
    if (!await dialog.confirm({ title: t('Remove "{name}"?', { name: s.deviceName }), body: t('That device stops getting notifications.'), confirmLabel: t('Remove'), danger: true })) return
    try { await api.deletePushSubscription(s.id); load() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not remove device'), true) }
  }

  return (
    <Section id={settings.features.messages ? 'send-a-family-message' : 'devices-with-notifications'} title={settings.features.messages ? t('Send a family message') : t('Devices with notifications')} icon={<BellIcon width={16} height={16} />}>
      {settings.features.messages && <SendMessageForm />}
      {settings.features.messages && <h3 className="settings-subhead">{t('Devices with notifications')}</h3>}
      {subs.length === 0 ? (
        <p className="settings-row-sub">{t('No devices have turned on notifications yet. Each phone turns them on in')} <a className="text-link" href="#/settings?tab=general&section=notifications">{t('Settings → General')}</a>.</p>
      ) : subs.map(s => (
        <div key={s.id} className="key-item">
          <div>
            <div className="settings-row-label">{s.deviceName}</div>
            <div className="settings-row-sub">
              {t('added {date}', { date: shortDate(new Date(s.createdAt)) })}{s.lastSuccessAt ? ` · ${t('delivered {date}', { date: shortDate(new Date(s.lastSuccessAt)) })}` : ` · ${t('never delivered')}`}
            </div>
          </div>
          <button className="icon-btn" onClick={() => remove(s)} aria-label={t('Remove {name}', { name: s.deviceName })}><TrashIcon width={16} height={16} /></button>
        </div>
      ))}
    </Section>
  )
}

const NAV_PREF_OPTIONS: { key: NavPref; label: string }[] = [
  { key: 'auto', label: msg('Auto') }, { key: 'bottom', label: msg('Bottom') }, { key: 'left', label: msg('Left') }, { key: 'right', label: msg('Right') },
]

/** Per-device nav position (bottom tab bar vs. a side rail) — kept in localStorage, not synced
 * settings, so each wall display / phone / tablet can pick its own. When `keyName` is passed
 * (display-scoped key), this is the ONLY Settings section a display ever sees — it also shows
 * what this display is paired as and an unpair action. */
const newSchemeId = () => `custom-${Math.random().toString(36).slice(2, 10)}` as const

/** Color scheme chips (built-in, Seasonal and the family's saved schemes), the same for the
 * household and for one device, plus Customize / Edit, which open the scheme editor sheet. On a
 * device, `scheme` undefined means "follow the household" and the first chip says so. Saved
 * schemes belong to the household, so a device's editor saves through `saveSettings` too. */
function ColorControls({ scheme, householdScheme, onScheme, household, device, saveSettings, legacy, legacyBackgrounds, legacyClear, onClearLegacy, resetLabel, onReset, resetConfirm }: {
  scheme: ColorScheme | undefined
  householdScheme?: ColorScheme // set on a device: shows the Household chip
  onScheme: (id: ColorScheme | undefined) => void
  household: Settings; device: DeviceAppearance
  saveSettings: (patch: Partial<Settings>) => Promise<void>
  legacy: CustomColors // loose custom colors from before saved schemes, at this level
  legacyBackgrounds?: { light: string; dark: string } // household: the old background presets
  legacyClear?: Partial<Settings> // household: the patch that clears them
  onClearLegacy?: () => void // device: clears them locally
  resetLabel: string; onReset: () => void
  resetConfirm?: string // asked first when the reset covers more than the scheme
}) {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark'
  // The family's schemes are edited on parent devices; any device can add one (saved for the family)
  // and switch itself to it.
  const { parentDevice, reloadCore } = useApp()
  const dialog = useDialog()
  const [manage, setManage] = useState(false)
  const [picking, setPicking] = useState(false)
  const valueId = useId()
  const customs = household.customSchemes ?? []
  const { skin } = resolveColors(household, device)
  const [editing, setEditing] = useState<{ draft: CustomScheme; isNew: boolean; fromLegacy?: boolean } | null>(null)
  const nameOf = (id: ColorScheme) => id === 'seasonal' ? t('Seasonal ({name})', { name: skinName(getSkin(seasonalSkinId())) }) : skinName(findSkin(id, customs))
  const skinOf = (id: ColorScheme) => id === 'seasonal' ? getSkin(seasonalSkinId()) : findSkin(id, customs)
  const dotsFor = (id: ColorScheme) => { const k = tokensFor(skinOf(id), dark); return [k.bg, k.card, k.accent] }
  // The row: the scheme in effect here, with a light+dark swatch ringed in its accent.
  const current = scheme ?? householdScheme ?? DEFAULT_SKIN_ID
  const [lightT, darkT] = [tokensFor(skinOf(current), false), tokensFor(skinOf(current), true)]
  const emojiOf = (id: ColorScheme) => id === 'seasonal' ? '🗓️' : skinOf(id).emoji
  const rowValue = scheme || !householdScheme ? `${emojiOf(current)} ${nameOf(current)}` : `🏠 ${t("The family's ({name})", { name: nameOf(householdScheme) })}`
  const pick = (id: ColorScheme | undefined) => {
    onScheme(id)
    announce(id ? t('{name} color scheme', { name: nameOf(id) }) : t("The family's color scheme"))
  }
  const activeCustom = customs.find(c => c.id === skin.id)
  const startFrom = (base: typeof skin, name: string): CustomScheme =>
    ({ id: newSchemeId(), name: name.slice(0, 30), emoji: base.emoji, light: paletteOf(base, false), dark: paletteOf(base, true) })
  const newScheme = () => setEditing({ draft: startFrom(skin, activeCustom ? t('{name} copy', { name: skin.name }) : t('My {name}', { name: skinName(skin) })), isNew: true })
  const oldLight = legacyBackgrounds && legacyBackgrounds.light !== 'warm' ? OLD_BACKGROUNDS[legacyBackgrounds.light] : undefined
  const oldDark = legacyBackgrounds && legacyBackgrounds.dark !== 'cocoa' ? OLD_BACKGROUNDS[legacyBackgrounds.dark] : undefined
  const hasLegacy = Object.keys(legacy).length > 0 || !!oldLight || !!oldDark
  const oldNames = [oldLight && t('{name} (light)', { name: tm(oldLight.name) }), oldDark && t('{name} (dark)', { name: tm(oldDark.name) })].filter(Boolean).join(t(' and '))
  const saveScheme = async (c: CustomScheme, isNew: boolean, fromLegacy?: boolean) => {
    if (!parentDevice) { // a wall screen or kid's device: add it to the family's list, use it here
      await api.addColorScheme(c)
      reloadCore()
      onScheme(c.id)
      if (fromLegacy) onClearLegacy?.()
      announce(t('{name} saved and selected on this device', { name: c.name }))
      setEditing(null)
      return
    }
    const list = isNew ? [...customs, c] : customs.map(x => x.id === c.id ? c : x)
    const selectHere = isNew && !householdScheme // household editor: a new scheme becomes the family's
    await saveSettings({ customSchemes: list, ...(selectHere ? { colorScheme: c.id } : {}), ...(fromLegacy && legacyClear ? legacyClear : {}) })
    if (isNew && householdScheme) onScheme(c.id) // device editor: this device switches to it
    if (fromLegacy) onClearLegacy?.()
    announce(isNew ? t('{name} saved and selected', { name: c.name }) : t('{name} saved', { name: c.name }))
    setEditing(null)
  }
  const deleteScheme = async (c: CustomScheme) => {
    await saveSettings({ customSchemes: customs.filter(x => x.id !== c.id), ...(household.colorScheme === c.id ? { colorScheme: DEFAULT_SKIN_ID } : {}) })
    if (device.skin === c.id || scheme === c.id) onScheme(householdScheme ? undefined : DEFAULT_SKIN_ID)
    announce(t('{name} deleted', { name: c.name }))
    setEditing(null)
  }
  return (
    <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <div className="device-pref-row">
        <span aria-hidden="true">{t('Color scheme')}</span>
        <button type="button" className="sheet-link scheme-row" aria-label={t('Color scheme')} aria-describedby={valueId} aria-haspopup="dialog" onClick={() => setPicking(true)}>
          <span className="scheme-swatch scheme-swatch-lg" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${lightT.bg} 50%, ${darkT.bg} 50%)`, borderColor: lightT.accentStrong }} />
          <span id={valueId} className="scheme-row-name">{rowValue}</span>
          <ChevronRight />
        </button>
      </div>
      {picking && (
        <SchemePickerSheet value={scheme} customs={customs} familyScheme={household.colorScheme}
          family={householdScheme ? { name: nameOf(householdScheme), skin: skinOf(householdScheme) } : undefined}
          onPick={id => pick(id as ColorScheme | undefined)} onClose={() => setPicking(false)}
          customActions={<>
            {customs.length > 0 && <button className="btn btn-secondary" aria-haspopup="dialog" onClick={() => { setPicking(false); setManage(true) }}>{t('Manage')}</button>}
            {customs.length < 10 && <button className="btn btn-secondary" onClick={() => { setPicking(false); newScheme() }}>＋ {t('New scheme')}</button>}
          </>}
          footer={<button className="btn btn-secondary" onClick={async () => {
            const body = resetConfirm ?? (hasLegacy ? t('This also removes the custom colors from an earlier version.') : undefined)
            if (body && !await dialog.confirm({ title: `${resetLabel}?`, body, confirmLabel: t('Reset') })) return
            onReset()
          }}>{resetLabel}</button>}
        />
      )}
      {manage && (
        <Sheet title={t('Your schemes')} onClose={() => setManage(false)}>
          {customs.length === 0 && <p className="settings-row-sub">{t("The family hasn't saved any schemes yet. Start one from the scheme you're on.")}</p>}
          {customs.length > 0 && (
            <ul className="scheme-list" aria-label={t('Your schemes')}>
              {customs.map(c => {
                const [bg, , accent] = dotsFor(c.id as ColorScheme)
                return (
                  <li key={c.id} className="scheme-list-row">
                    <span className="scheme-swatch" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${bg} 50%, ${accent} 50%)` }} />
                    <span className="scheme-list-name">{c.emoji || '🎨'} {c.name}{household.colorScheme === c.id && <span className="scheme-list-note"> · {t("the family's")}</span>}</span>
                    {parentDevice && <>
                      <button className="btn btn-secondary" onClick={() => { setManage(false); setEditing({ draft: c, isNew: false }) }} aria-label={t('Edit {name}', { name: c.name })}>{t('Edit')}</button>
                      <button className="btn btn-danger" aria-label={t('Delete {name}', { name: c.name })} onClick={async () => {
                        if (await dialog.confirm({ title: t('Delete “{name}”?', { name: c.name }), body: t('Screens using it go back to Peacock.'), confirmLabel: t('Delete'), danger: true })) deleteScheme(c)
                      }}>{t('Delete')}</button>
                    </>}
                  </li>
                )
              })}
            </ul>
          )}
          {!parentDevice && customs.length > 0 && <p className="settings-row-sub">{t("Editing and deleting the family's schemes is done on a parent's device.")}</p>}
          {customs.length < 10
            ? <button className="btn btn-primary btn-block scheme-new-btn" onClick={() => { setManage(false); newScheme() }}>＋ {t('New scheme')}</button>
            : <p className="settings-row-sub">{t('The family has 10 saved schemes, the most it can keep.')}{parentDevice ? ` ${t('Delete one to make another.')}` : ''}</p>}
        </Sheet>
      )}
      {hasLegacy && (
        <div className="scheme-legacy" role="note">
          {Object.keys(legacy).length > 0 && <span>{householdScheme ? t('Custom colors from an earlier version are applied on top of this scheme on this device.') : t('Custom colors from an earlier version are applied on top of this scheme.')}</span>}
          {oldNames && <span>{t('The family also chose the {names} background in an earlier version. It no longer shows; save it as a scheme to keep that look.', { names: oldNames })}</span>}
          <div className="scheme-actions">
            <button className="btn btn-secondary" onClick={() => {
              const meadow = getSkin('meadow')
              const light = { ...(oldLight ? { ...paletteOf(meadow, false), bg: oldLight.bg, card: oldLight.card, text: oldLight.text } : paletteOf(skin, false)), ...legacy } as Palette
              const darkBase = oldDark ? { ...paletteOf(meadow, true), bg: oldDark.bg, card: oldDark.card, text: oldDark.text } : paletteOf(oldLight ? meadow : skin, true)
              const darkP = { ...darkBase, ...(legacy.accent ? { accent: legacy.accent } : {}) }
              const name = tm(oldLight?.name ?? oldDark?.name ?? t('Custom'))
              setEditing({ draft: { id: newSchemeId(), name, emoji: oldLight?.name === 'Sage' ? '🌿' : '🎨', light, dark: darkP }, isNew: true, fromLegacy: true })
            }}>{t('Save as a scheme')}</button>
            <button className="btn btn-secondary" onClick={() => { if (legacyClear) void saveSettings(legacyClear); onClearLegacy?.(); announce(t('Old colors removed')) }}>{t('Remove them')}</button>
          </div>
        </div>
      )}
      {editing && <SchemeSheet draft={editing.draft} isNew={editing.isNew} onClose={() => setEditing(null)}
        onSave={c => saveScheme(c, editing.isNew, editing.fromLegacy)} onDelete={editing.isNew ? undefined : () => deleteScheme(editing.draft)} />}
    </div>
  )
}

const PALETTE_FIELDS: { key: keyof Palette; label: string }[] = [
  { key: 'bg', label: msg('Background') }, { key: 'card', label: msg('Cards') }, { key: 'text', label: msg('Text') }, { key: 'accent', label: msg('Accent') },
]

/** One saved scheme: both modes side by side, each with a live preview and its contrast checks.
 * Save stays off until every check passes in both modes. */
function SchemeSheet({ draft, isNew, onClose, onSave, onDelete }: {
  draft: CustomScheme; isNew: boolean; onClose: () => void; onSave: (c: CustomScheme) => Promise<void>; onDelete?: () => Promise<void>
}) {
  const [c, setC] = useState(draft)
  const [busy, setBusy] = useState(false)
  const dialog = useDialog()
  const setColor = (mode: 'light' | 'dark', key: keyof Palette, v: string) => setC(x => ({ ...x, [mode]: { ...x[mode], [key]: v } }))
  const checks = { light: paletteChecks(c.light, false), dark: paletteChecks(c.dark, true) }
  const failing = [...checks.light, ...checks.dark].filter(k => k.ratio < 4.5).length
  const canSave = !!c.name.trim() && failing === 0 && !busy
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn() } finally { setBusy(false) } }
  return (
    <Sheet title={isNew ? t('New color scheme') : t('Edit {name}', { name: draft.name })} onClose={onClose}
      actions={<button className="btn btn-primary" disabled={!canSave} onClick={() => run(() => onSave({ ...c, name: c.name.trim() }))}>{isNew ? t('Save and use') : t('Save')}</button>}>
      <div className="row-2">
        <div className="field"><label htmlFor="scheme-name">{t('Name')}</label><input id="scheme-name" type="text" maxLength={30} value={c.name} onChange={e => setC({ ...c, name: e.target.value })} /></div>
        <div className="field scheme-emoji"><label htmlFor="scheme-emoji">{t('Emoji')}</label><input id="scheme-emoji" type="text" maxLength={8} value={c.emoji} onChange={e => setC({ ...c, emoji: e.target.value })} /></div>
      </div>
      <div className="scheme-modes">
        {(['light', 'dark'] as const).map(mode => {
          const b = baseFromPalette(c[mode], mode === 'dark')
          return (
            <section key={mode} className="scheme-mode" aria-label={mode === 'light' ? t('Light mode') : t('Dark mode')}>
              <h3 className="scheme-mode-title">{mode === 'light' ? `☀️ ${t('Light mode')}` : `🌙 ${t('Dark mode')}`}</h3>
              <div className="scheme-preview" style={{ background: b.bg, borderColor: b.border }} aria-hidden="true">
                <div className="scheme-preview-card" style={{ background: b.card, color: b.text, borderColor: b.border }}>
                  <strong>{t('Soccer practice')}</strong>
                  <span style={{ color: b.textDim }}>{formatTime('16:00')} · {t('Park field')}</span>
                  <span className="scheme-preview-btn" style={{ background: accentFill(b.accent) }}>{t('Done')}</span>
                </div>
              </div>
              {PALETTE_FIELDS.map(f => (
                <div key={f.key} className="device-pref-row">
                  <span>{tm(f.label)}</span>
                  <input type="color" value={c[mode][f.key]} aria-label={mode === 'light' ? t('{color}, light mode', { color: tm(f.label) }) : t('{color}, dark mode', { color: tm(f.label) })} onChange={e => setColor(mode, f.key, e.target.value)} />
                </div>
              ))}
              <ul className="scheme-checks">
                {checks[mode].map(k => (
                  <li key={k.label}><span>{tm(k.label)}</span><span className={`contrast-badge ${k.ratio >= 4.5 ? 'ok' : 'bad'}`}>{k.ratio >= 4.5 ? '✓' : t('Too low')} {k.ratio.toFixed(1)}:1</span></li>
                ))}
              </ul>
            </section>
          )
        })}
      </div>
      <p className="settings-row-sub">{failing ? tn(failing, '{n} check below 4.5:1. Adjust the colors until every check passes to save.', '{n} checks below 4.5:1. Adjust the colors until every check passes to save.') : t('Readable in both modes. Accent buttons adjust themselves so their labels stay readable.')}</p>
      {onDelete && (
        <div className="sheet-danger-zone">
          <button className="link-btn link-danger" disabled={busy} onClick={async () => {
            if (await dialog.confirm({ title: t('Delete “{name}”?', { name: draft.name }), body: t('Screens using it go back to Peacock.'), confirmLabel: t('Delete'), danger: true })) run(onDelete)
          }}>{t('Delete scheme')}</button>
        </div>
      )}
    </Sheet>
  )
}

// What people search for when they mean colors and light or dark (Settings' search).
const THEME_WORDS = [msg('Theme'), msg('Dark mode'), msg('Light mode'), msg('Colors')]
/** Every currency the browser knows, named in the screen's language ("EUR · Euro"). */
const currencies = () => {
  const names = new Intl.DisplayNames(intlLocale(), { type: 'currency' })
  return Intl.supportedValuesOf('currency').map(code => ({ code, label: `${code} · ${names.of(code) ?? code}` }))
}

/** Which language this screen shows. On someone's own device it's saved in their profile (it
 * follows them to all their devices); on a wall screen or shared device, on this device only.
 * Either way, nothing picked means the family's language (Household). */
function LanguageSection() {
  const { members, meMemberId, settings, toast, reloadCore } = useApp()
  const device = useDeviceAppearance()
  const me = members.find(m => m.id === meMemberId)
  const [saving, setSaving] = useState(false)
  const family = pickLang({ family: settings.language })
  const fallback = pickLang({ device: me ? device.language : null, family: settings.language })
  const pick = async (value: string) => {
    const next = LANGUAGES.find(l => l.key === value)?.key ?? null
    if (!me) { setDeviceAppearance({ ...device, language: next ?? undefined }); return }
    setSaving(true)
    try { await api.setMemberLanguage(me.id, next); reloadCore() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save the language'), true) } finally { setSaving(false) }
  }
  return (
    <Section id="language" title={t('Language on this device')} keywords={['Language', 'Sprache', 'English', 'Deutsch']}>
      <div className="settings-row">
        <div>
          <label className="settings-row-label" htmlFor="language-select">{t('Language')}</label>
          <div className="settings-row-sub">{me
            ? t("Saved in {name}'s profile, so it follows them to all their devices.", { name: me.name })
            : t('Saved on this device only. A device that belongs to someone uses their language.')}</div>
        </div>
        <Choose hideLabel label={t('Language')} id="language-select" value={(me ? me.language : device.language) ?? ''} disabled={saving} onChange={next => pick(next)} sheet
          options={[
            { value: '', label: fallback === family && !(me && device.language)
            ? t("🏠 Use the family's ({language})", { language: languageName(family) })
            : t("Use this device's ({language})", { language: languageName(fallback) }) },
            ...LANGUAGES.map(l => ({ value: l.key, label: l.label, lang: l.key })),
          ]} />
      </div>
    </Section>
  )
}

function DeviceAppearanceSection() {
  const { settings, parentPhone } = useApp()
  const summary = deviceChips(settings, useDeviceAppearance(), parentPhone)
  return (
    <SummarySection id="appearance-on-this-device" title={t('Appearance on this device')} icon={<PaletteIcon width={16} height={16} />} summary={summary}
      keywords={[t('Mode'), t('Color scheme'), t('Typeface'), t('Text size'), t('Density'), t('Time format'), t('Clock time zone'), t('Low-stimulation mode'), ...THEME_WORDS.map(x => tm(x))]}>
      <DeviceAppearanceRows />
    </SummarySection>
  )
}

/** "On this device" overrides of the household appearance - each defaults to the household value. */
function DeviceAppearanceRows() {
  const { settings, reloadCore, toast, parentPhone } = useApp()
  const saveHousehold = async (patch: Partial<Settings>) => {
    try { await api.updateSettings(patch); reloadCore() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  const device = useDeviceAppearance()
  const set = (patch: DeviceAppearance) => setDeviceAppearance({ ...device, ...patch })
  const rows = [
    { key: 'themeMode' as const, label: msg('Mode'), options: THEME_MODES },
    { key: 'textScale' as const, label: msg('Text size'), options: TEXT_SCALES.map(o => ({ ...o, label: TEXT_SCALE_NAMES[o.key] })) },
    { key: 'density' as const, label: msg('Density'), options: DEVICE_DENSITIES },
  ]
  return (
    <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <div className="settings-row-sub">{t("Leave a setting on 🏠 the family's to follow it. Pick anything else to change it on this device only.")}</div>

      {rows.slice(0, 1).map(r => {
        const household = tm(r.options.find(o => o.key === settings[r.key])?.label ?? '')
        return (
          <div key={r.key} className="device-pref-row">
            <span>{tm(r.label)}</span>
            <Choose hideLabel label={t('{setting} on this device', { setting: tm(r.label) })} value={device[r.key] ?? ''} onChange={next => set({ [r.key]: next || undefined })} sheet
              options={[
                { value: '', label: t("🏠 Use the family's ({name})", { name: household }) },
                ...r.options.map(o => ({ value: o.key, label: tm(o.label) })),
              ]} />
          </div>
        )
      })}
      <ColorControls
        scheme={device.skin} householdScheme={settings.colorScheme}
        onScheme={id => set({ skin: id })}
        household={settings} device={device} saveSettings={saveHousehold}
        legacy={device.custom ?? {}} onClearLegacy={() => set({ custom: undefined })}
        resetLabel={t("Reset this device's appearance")}
        resetConfirm={t("Mode, color scheme, text size, density, typeface, time format and low-stimulation mode go back to the family's settings on this device.")}
        onReset={() => { set({ themeMode: undefined, skin: undefined, custom: undefined, textScale: undefined, density: undefined, font: undefined, timeFormat: undefined, clockZone: undefined, lowStim: undefined }); announce(t("This device follows the family's appearance")) }}
      />

      {rows.slice(1).map(r => {
        const household = tm(r.options.find(o => o.key === settings[r.key])?.label ?? '')
        // A parent's phone is compact unless it picks a density (density.ts), so its default says so.
        const phoneDensity = r.key === 'density' && effectiveDensity(settings, { ...device, density: undefined }, parentPhone) !== effectiveDensity(settings, { ...device, density: undefined })
        return (
          <div key={r.key} className="device-pref-row">
            <span>{tm(r.label)}</span>
            <Choose hideLabel label={t('{setting} on this device', { setting: tm(r.label) })} value={device[r.key] ?? ''} onChange={next => set({ [r.key]: next || undefined })} sheet
              options={[
                { value: '', label: phoneDensity ? t('Phone default (Compact)') : t("🏠 Use the family's ({name})", { name: household }) },
                ...r.options.map(o => ({ value: o.key, label: tm(o.label) })),
              ]} />
          </div>
        )
      })}
      <TypefaceRow options={fontOptions()} value={device.font} family={settings.typeface ?? 'default'} onPick={key => { set({ font: key }); announce(key ? t('{name} typeface', { name: fontName(key) ?? '' }) : t("The family's typeface")) }} />
      <div className="device-pref-row">
        <span>{t('Time format')}</span>
        <Choose hideLabel label={t('Time format on this device')} value={device.timeFormat ?? ''} onChange={next => set({ timeFormat: deviceTimeFormat(next) })} sheet
          options={[
            { value: '', label: `🏠 ${t("Use the family's ({name})", { name: tm(TIME_FORMATS.find(o => o.key === (settings.timeFormat ?? 'auto'))?.label ?? '').split(' (')[0] })}` },
            ...TIME_FORMATS.slice(1).map(o => ({ value: o.key, label: tm(o.label) })),
          ]} />
      </div>
      <div className="device-pref-row">
        <span>{t('Clock time zone')}</span>
        <Choose hideLabel label={t('Clock time zone on this device')} value={device.clockZone ?? ''} onChange={next => { set({ clockZone: next === 'device' ? 'device' : undefined }); announce(next ? t("The clock shows this device's time zone") : t("The clock shows the family's time zone")) }}
          options={[
            { value: '', label: `🏠 ${t("The family's ({name})", { name: tzCity(settings.timezone ?? 'UTC') })}` },
            { value: 'device', label: t("This device's ({name})", { name: tzCity(Intl.DateTimeFormat().resolvedOptions().timeZone) }) },
          ]} />
      </div>
      <Switch checked={!!device.lowStim} onChange={() => { set({ lowStim: !device.lowStim || undefined }); announce(device.lowStim ? t('Low-stimulation mode off') : t('Low-stimulation mode on')) }} label={t('Low-stimulation mode')} id="lowstim-label" hint={t('Flat, calm colors, no motion and more room. Colors become a thin bar beside each event.')} />

    </div>
  )
}

/** This display → Pin a checklist: Get stuff done opens straight into it on this screen (App.tsx
 * PinnedChecklist), all day or between two times. Kept on the device with its other preferences. */
function DevicePinRows() {
  const { settings } = useApp()
  const device = useDeviceAppearance()
  const [lists, setLists] = useState<List[]>([])
  const on = settings.features.lists
  useEffect(() => { if (on) api.getLists().then(setLists).catch(() => { /* the pick stays as it was */ }) }, [on])
  if (!on) return null
  const set = (patch: DeviceAppearance) => setDeviceAppearance({ ...device, ...patch })
  const choices = lists.filter(l => l.kind !== 'shopping' && !l.archived) // shopping lists have Shopping mode
  const pinned = choices.find(l => l.id === device.pinList)
  const timed = !!(device.pinList && device.pinFrom && device.pinTo)
  return (
    <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <div className="device-pref-row" id="pin-checklist">
        <span>{t('Pin a checklist')}</span>
        <Choose hideLabel label={t('Pin a checklist')} value={device.pinList ?? ''} onChange={next => {
          const id = next
          set(id ? { pinList: id } : { pinList: undefined, pinFrom: undefined, pinTo: undefined })
          announce(id ? t('Pinned: {name}', { name: choices.find(l => l.id === id)?.name ?? '' }) : t('No checklist pinned'))
        }} sheet
          options={[
            { value: '', label: t('Off') },
            ...(device.pinList && !pinned && lists.length > 0 ? [{ value: device.pinList, label: t("A list that's gone") }] : []),
            ...choices.map(l => ({ value: l.id, label: `${l.emoji ? `${l.emoji} ` : ''}${l.name}` })),
          ]} />
      </div>
      {device.pinList && (
        <div className="device-pref-row">
          <span>{t('When')}</span>
          <Choose hideLabel label={t('When the checklist is pinned')} value={timed ? 'window' : ''} onChange={next => set(next ? { pinFrom: '19:00', pinTo: '20:30' } : { pinFrom: undefined, pinTo: undefined })}
            options={[
              { value: '', label: t('All day') },
              { value: 'window', label: t('Between set times') },
            ]} />
        </div>
      )}
      {timed && (
        <div className="row-2">
          <div className="field" style={{ margin: 0 }}><label htmlFor="pin-from">{t('From')}</label><input id="pin-from" type="time" value={device.pinFrom} onChange={e => e.target.value && set({ pinFrom: e.target.value })} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="pin-to">{t('To')}</label><input id="pin-to" type="time" value={device.pinTo} onChange={e => e.target.value && set({ pinTo: e.target.value })} /></div>
        </div>
      )}
      <div className="settings-row-sub">{device.pinList
        ? timed
          ? t('This screen opens straight into Get stuff done for {list}, {from}–{to}. Board leaves it; it comes back when the screen goes idle.', { list: pinned?.name ?? t('the list'), from: formatTime(device.pinFrom!), to: formatTime(device.pinTo!) })
          : t('This screen opens straight into Get stuff done for {list}. Board leaves it; it comes back when the screen goes idle.', { list: pinned?.name ?? t('the list') })
        : t('Open a routine like Bedtime on this screen by itself, full screen.')}</div>
    </div>
  )
}

/** This screen's Open Kinwall to: the pages it can open to (Home, Newscast, then this device's nav)
 * and the one it opens to now (a page that's gone, or Lock view, means Home: calendarViews.ts startHash). */
function useStartPage() {
  const { settings, nav } = useApp()
  const device = useDeviceAppearance()
  const starts = startPages(nav.map(i => i.key), settings.features.newscast !== false)
  const start = device.lockView ? 'home' : availableStartPage(device.startPage, nav.map(i => i.key), settings.features.newscast !== false)
  const startLabel = (key: string) => key === 'newscast' ? t('Newscast') : tm(nav.find(i => i.key === key)?.label ?? msg('Home'))
  return { starts, start, startLabel }
}

/** Device-only behavior for this screen: member focus, locked calendar view, the Board's lists,
 * acting as a wall screen, keeping the screen on and going back to Home when idle. Stored
 * alongside the device appearance. `display`: a paired wall screen or kid's device, always a wall screen (no switch). */
function ScreenFocusRows() {
  const { members, focusMemberId, focusLocked, settings } = useApp()
  const isPhone = useIsPhone()
  const device = useDeviceAppearance()
  const set = (patch: DeviceAppearance) => setDeviceAppearance({ ...device, ...patch })
  const focus = members.find(m => m.id === focusMemberId)
  const { starts, start, startLabel } = useStartPage()
  return (
    <>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
        <div className="device-pref-row">
          <span>{t('Show only')}</span>
          {focusLocked ? <span className="settings-row-sub" style={{ margin: 0 }}>{focus ? `${focus.avatar} ${focus.name}` : t('Everyone')} · {t('Set by a parent')}</span> : (
          <Choose hideLabel label={t('Show only')} value={focus?.id ?? ''} onChange={next => { set({ focusMemberId: next || undefined }); announce(next ? t('Showing only {name}', { name: members.find(m => m.id === next)?.name ?? '' }) : t('Showing everyone')) }} sheet
            options={[
              { value: '', label: t('Everyone') },
              ...members.filter(m => m.kind !== 'pet').map(m => ({ value: m.id, label: `${m.avatar} ${m.name}` })),
            ]} />
          )}
        </div>
        {focus && (
          <Switch checked={!device.focusHideShared} onChange={() => set({ focusHideShared: !device.focusHideShared || undefined })} label={t('Also show things for everyone')} id="focus-shared-label" />
        )}
        <div className="settings-row-sub">{focus ? (device.focusHideShared ? t("Only {name}'s events, chores and lists show here.", { name: focus.name }) : t("Only {name}'s events, chores and lists show here, plus ones with nobody assigned.", { name: focus.name })) : focusLocked ? t('This screen is shared by the whole family. A parent can change who it belongs to under Settings → Access.') : t('Pin this screen to one person — handy for a display in a bedroom.')}</div>
        <div className="device-pref-row">
          <span>{t('Lock view')}</span>
          {/* Home's views, then Calendar's. Locked to a calendar view, Calendar takes Home's place in the nav. */}
          <Choose hideLabel label={t('Lock view')} value={device.lockView ?? ''} onChange={next => set({ lockView: (next || undefined) as LockedView | undefined })}
            options={[
              { value: '', label: t('Off') },
              ...([{ value: 'board', label: t('Board'), detail: t('Home') }, ...(settings.features.newscast !== false ? [{ value: 'newscast', label: t('Newscast'), detail: t('Home') }] : [])]),
              ...CALENDAR_VIEWS.map(v => ({ value: v, label: viewLabel(v, isPhone), detail: t('Calendar') })),
            ]} />
        </div>
        <div className="device-pref-row">
          <span>{t('Open Kinwall to')}</span>
          {device.lockView ? <span className="settings-row-sub" style={{ margin: 0 }}>{t('Set by Lock view')}</span> : (
          <Choose hideLabel label={t('Open Kinwall to')} value={start} onChange={next => set({ startPage: next === 'home' ? undefined : next })} sheet
            options={starts.map(key => ({ value: key, label: startLabel(key), detail: key === 'home' ? t('Board') : key === 'newscast' ? t('Home') : undefined }))} />
          )}
        </div>
        <DeviceBoardLayoutRows />
        {!device.boardLayout && <div className="device-pref-row">
          <span>{t('Board chores & to-dos')}</span>
          <Choose hideLabel label={t('Board chores and to-dos')} value={device.boardLists ?? ''} onChange={next => set({ boardLists: (next || undefined) as DeviceAppearance['boardLists'] })}
            options={[
              { value: '', label: t('Auto') },
              { value: 'counts', label: t('Counts') },
              { value: 'full', label: t('Full lists') },
            ]} />
        </div>}
      </div>
      <DeviceTidbitRows />
      <DevicePinRows />
    </>
  )
}

/** This display → Wall-screen behavior: acting as a wall, staying awake, going back to Home. */
function WallBehaviorRows({ display }: { display: boolean }) {
  const { parentDevice } = useApp()
  const device = useDeviceAppearance()
  const set = (patch: DeviceAppearance) => setDeviceAppearance({ ...device, ...patch })
  const idleReset = device.idleReset ?? wallDefaultsOn(parentDevice, device)
  const keepOn = device.keepAwake ?? wallDefaultsOn(parentDevice, device)
  const { start, startLabel } = useStartPage()
  return (
    <>
      {!display && (
        <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <Switch checked={!!device.wallScreen} onChange={() => { set({ wallScreen: !device.wallScreen || undefined }); announce(device.wallScreen ? t('Wall screen off') : t('Wall screen on')) }} label={t('Use as a wall screen')} id="wall-screen-label" hint={t("Acts like a wall screen: stays awake, goes back to Home when idle, and rests on the Night screen at night. Your access doesn't change.")} />

        </div>
      )}
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <Switch checked={keepOn} onChange={() => set({ keepAwake: !keepOn })} label={t('Keep the screen on')} id="keep-awake-label" />
        <div className="settings-row-sub">{t("Stops this screen from dimming and locking while Kinwall is open. On by default for wall screens and kids' devices, off on parents' phones and computers. Shopping mode and an open recipe keep the screen on either way.")}</div>
      </div>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <Switch checked={idleReset} onChange={() => set({ idleReset: !idleReset })} label={start === 'home' ? t('Back to Home when idle') : t('Back to {page} when idle', { page: startLabel(start) })} id="idle-reset-label" />
        <div className="settings-row-sub">{t("After 2 minutes without a tap, this screen closes what's open and goes back to the page it opens to, but never while an activity is open. Handy on the wall; on by default there, off on parents' phones and computers.")}</div>
      </div>
    </>
  )
}

function TimeCuesSection() {
  const d = useDeviceAppearance()
  const warnings = d.warnings ?? []
  // timeCuesSummary's times and repeat, in the current language
  const summary = timeCuesSummary({ nowNext: d.nowNext ?? true, warnings, repeat: d.warningRepeat, sound: !!d.warningSound }).map(c =>
    c.icon === '🔔' ? { ...c, label: t('At {list} min', { list: new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format([...warnings].sort((a, b) => b - a).map(String)) }) }
    : c.icon === '🔁' && d.warningRepeat ? { ...c, label: t('Every {every} min in the last {within}', { every: d.warningRepeat.every, within: d.warningRepeat.within }) }
    : c)
  return <SummarySection id="time-cues" title={t('Time cues')} summary={summary} keywords={[t('Now / Next'), t('Transition warnings'), t('Sound')]}><TimeCueRows /></SummarySection>
}

/** Now / Next and transition warnings on this device. */
function TimeCueRows() {
  const device = useDeviceAppearance()
  const set = (patch: DeviceAppearance) => setDeviceAppearance({ ...device, ...patch })
  const warnings = device.warnings ?? []
  const anyWarnings = warningTimes(warnings, device.warningRepeat).length > 0
  const nowNext = device.nowNext ?? true
  return (
    <>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <Switch checked={nowNext} onChange={() => set({ nowNext: !nowNext })} label={t('Now / Next')} id="nownext-label" />
        <div className="settings-row-sub">{t("What's on now and what's next today, with a countdown, above the calendar.")}</div>
      </div>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <div className="settings-row-label" aria-hidden="true">{t('Transition warnings')}</div>
        <div className="settings-row-sub">{t("A calm banner before the next event, or before it's time to leave. Pick one or more times, add your own, or repeat them as the event gets close. Held at night, unless the family turns that off under Night.")}</div>
        <MinutesPicker idBase="warn" label={t('Transition warnings')} presets={[10, 5, 1]} minutes={warnings} repeat={device.warningRepeat ?? null} repeatDefault={{ every: 1, within: 5 }}
          onOff={() => set({ warnings: undefined, warningRepeat: undefined })}
          onChange={(minutes, repeat) => set({ warnings: minutes.length ? minutes : undefined, warningRepeat: repeat ?? undefined })} />
        {anyWarnings && (
          <Switch checked={!!device.warningSound} onChange={() => set({ warningSound: !device.warningSound || undefined })} label={t('Sound')} id="warning-sound-label" />
        )}
        {anyWarnings && <div className="settings-row-sub">{t('A soft chime with each warning.')}</div>}
      </div>
    </>
  )
}

/** Minutes-before picker shared by this device's transition warnings and a member's transition
 * reminders: preset chips, your own times (1-120, up to 8 in all), and "every N min during the
 * last M". `onOff` adds an Off chip that clears everything. */
function MinutesPicker({ idBase, label, presets, minutes, repeat, onChange: save, onOff, minEvery = 1, repeatDefault }: {
  idBase: string; label: string; presets: number[]; minutes: number[]; repeat: WarningRepeat | null; minEvery?: number; repeatDefault: WarningRepeat
  onChange: (minutes: number[], repeat: WarningRepeat | null) => void; onOff?: () => void
}) {
  // A picked time the repeat already reaches (10 with "every 5 in the last 30") does nothing: gray it out and drop it.
  const covered = (m: number, r: WarningRepeat | null) => !!r && m <= r.within && m % r.every === 0
  const onChange = (ms: number[], r: WarningRepeat | null) => save(ms.filter(m => !covered(m, r)), r)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const sorted = (xs: number[]) => [...new Set(xs)].sort((a, b) => b - a)
  const toggle = (m: number) => onChange(minutes.includes(m) ? minutes.filter(x => x !== m) : sorted([...minutes, m]), repeat)
  const custom = minutes.filter(m => !presets.includes(m))
  const full = minutes.length >= MAX_WARNING_TIMES
  const n = Number(draft)
  const valid = Number.isInteger(n) && n >= 1 && n <= 120
  const add = () => {
    if (!valid || full) return
    onChange(sorted([...minutes, n]), repeat)
    announce(tn(n, '{n} minute added', '{n} minutes added'))
    setDraft(''); setAdding(false)
  }
  const none = minutes.length === 0 && !repeat
  return (
    <>
      <div className="chip-row" role="group" aria-label={label}>
        {onOff && <button className={`chip ${none ? 'active' : ''}`} aria-pressed={none} onClick={onOff}>{t('Off')}</button>}
        {presets.map(m => covered(m, repeat)
          ? <button key={m} className="chip" disabled aria-label={t('{n} min, covered by the repeat', { n: m })}>{t('{n} min', { n: m })}</button>
          : <button key={m} className={`chip ${minutes.includes(m) ? 'active' : ''}`} aria-pressed={minutes.includes(m)} disabled={full && !minutes.includes(m)} onClick={() => toggle(m)}>{t('{n} min', { n: m })}</button>
        )}
        {custom.filter(m => !covered(m, repeat)).map(m => (
          <button key={m} className="chip active" aria-label={t('Remove {n} min', { n: m })} onClick={() => toggle(m)}>{t('{n} min', { n: m })} ✕</button>
        ))}
        {!adding && <button className="chip" disabled={full} onClick={() => setAdding(true)}>{t('Add…')}</button>}
      </div>
      {adding && (
        <div className="minutes-row">
          <input id={`${idBase}-add`} type="number" inputMode="numeric" min={1} max={120} step={1} value={draft} autoFocus aria-label={t('Minutes before (1 to 120)')}
            onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add(); if (e.key === 'Escape') setAdding(false) }} />
          <span>{t('min before')}</span>
          <button className="btn btn-primary" disabled={!valid} onClick={add}>{t('Add')}</button>
          <button className="btn btn-secondary" onClick={() => { setDraft(''); setAdding(false) }}>{t('Cancel')}</button>
        </div>
      )}
      {full && <div className="settings-row-sub">{t("That's {n} times, the most there can be. Tap one to remove it.", { n: MAX_WARNING_TIMES })}</div>}
      <Switch checked={!!repeat} onChange={() => onChange(minutes, repeat ? null : repeatDefault)} label={t('Repeat as it gets close')} id={`${idBase}-repeat-label`} />
      {repeat && presets.some(m => covered(m, repeat)) && <div className="settings-row-sub">{t('Grayed-out times are already covered by the repeat.')}</div>}
      {repeat && (
        <div className="minutes-row">
          <span>{t('Every')}</span>
          <Choose hideLabel label={t('Repeat every')} value={repeat.every} onChange={next => { const every = next; onChange(minutes, { every, within: Math.max(every, repeat.within) }) }} sheet
            options={REPEAT_EVERY.filter(v => v >= minEvery).map(v => ({ value: v, label: t('{n} min', { n: v }) }))} />
          <span>{t('during the last')}</span>
          <Choose hideLabel label={t('During the last')} value={repeat.within} onChange={next => onChange(minutes, { ...repeat, within: next })} sheet
            options={REPEAT_WITHIN.filter(v => v >= repeat.every).map(v => ({ value: v, label: t('{n} min', { n: v }) }))} />
        </div>
      )}
    </>
  )
}

/** The Night screen's pictures: the plain clock, or a dim slideshow cycling through the picked
 * sources (Screensaver.tsx). The family picks for every wall screen; a screen can pick its own. */
const SAVER_OPTIONS: { key: SaverSource; label: string }[] = [
  { key: 'drawings', label: msg('Drawings') }, { key: 'photos', label: msg('Family photos') }, { key: 'folder', label: msg('Photo folder') }, { key: 'google', label: msg('Google Photos') }, { key: 'art', label: msg('Art (The Met)') }, { key: 'nature', label: msg('Nature') },
]
/** A source the family can show: family photos on, drawings with Paint on, a photo folder on this server, Google Photos connected with albums picked. */
const saverOffered = (key: SaverSource, settings: Settings) => (key !== 'photos' || settings.features.photos) && (key !== 'drawings' || settings.features.paint) && (key !== 'google' || settings.googlePhotos === 'ready') && (key !== 'folder' || !!settings.photoFolder)
const CLOCK_POSITIONS: { key: ClockPos | ''; label: string }[] = [
  { key: '', label: msg('Moves around') }, { key: 'center', label: msg('Center') }, { key: 'top-left', label: msg('Top left') }, { key: 'top-right', label: msg('Top right') }, { key: 'bottom-left', label: msg('Bottom left') }, { key: 'bottom-right', label: msg('Bottom right') },
]
/** Back from Google Photos' sign-in (routes/oauth.ts → #/settings?googlePhotos=…): reopen the family's Night screen. */
const googlePhotosReturn = () => new URLSearchParams(location.hash.split('?')[1] || '').get('googlePhotos')

/** Summary chips for a Night screen's choices; `family`: marked as the family's (🏠). */
function nightChips(n: NightFields, settings: Settings, family = false): Chip[] {
  const sources = SAVER_OPTIONS.filter(o => n.saverSources?.includes(o.key) && saverOffered(o.key, settings)).map(o => tm(o.label))
  const posLabel = n.clockPos && CLOCK_POSITIONS.find(p => p.key === n.clockPos)?.label
  const pos = posLabel ? (lang() === 'en' ? posLabel.toLowerCase() : tm(posLabel)) : undefined
  const every = n.saverEvery ?? 5
  // nightSummary's clock position and timing, in the current language
  const chips = nightSummary({ sources, every, bright: n.saverBright ?? 'low', clock: n.saverClock !== false, pos }).map(c =>
    c.icon === '⏱️' ? { ...c, label: t('Every {n} min', { n: every }) }
    : c.icon === '🕒' && pos ? { ...c, label: sources.length ? tc('night', 'Clock {pos}', { pos }) : t('Clock only, {pos}', { pos }) }
    : c)
  return family ? chips.map(c => ({ ...c, family: true })) : chips
}

/** For the whole family: Night. One schedule (the night hours, quietFrom / quietTo) and what it
 * does: wall screens rest (showing the Night screen, with what they show and the wake PIN) and
 * reminders are held (notify.ts, wallScreen.ts remindersHeld). Each effect can be turned off. */
function NightSection({ settings, onSaved, toast }: { settings: Settings; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const [returned] = useState(googlePhotosReturn)
  useEffect(() => {
    if (!returned) return
    if (returned === 'canceled') toast(t('{who} sign-in canceled — nothing was connected', { who: 'Google' }), true)
    if (returned === 'failed') toast(t("Google Photos didn't connect. Try again."), true)
    const q = new URLSearchParams(location.hash.split('?')[1] || '')
    q.delete('googlePhotos')
    history.replaceState(history.state, '', `#/settings${q.toString() ? `?${q}` : ''}`)
  }, [returned]) // eslint-disable-line react-hooks/exhaustive-deps
  const saveSettings = async (patch: Partial<Settings>) => {
    try { await api.updateSettings(patch); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  const look = familyNightFields(settings.nightLook)
  const saveLook = (patch: NightFields) => saveSettings({ nightLook: toNightLook({ ...look, ...patch }) })
  const on = !!settings.quietFrom && !!settings.quietTo
  const rest = settings.nightRest !== false
  const hold = settings.nightHoldReminders !== false
  const summary = nightHoursChips(on ? { hours: nightHoursLabel(settings), rest, hold, pin: settings.quietPin } : null)
  return (
    <SummarySection id="night" title={t('Night')} summary={summary} startOpen={!!returned}
      keywords={[t('Night hours'), ...(on ? [t('Rest at night')] : []), ...NIGHT_SCREEN_WORDS.map(w => tm(w)), ...(on && rest ? [t('PIN to wake at night')] : []), ...(on ? [t('Hold reminders at night')] : [])]}>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <div className="settings-row-label" aria-hidden="true">{t('Night hours')}</div>
        <Segmented label={t('Night hours')} value={on ? 'on' : 'off'}
          onChange={v => { if (v === 'off') saveSettings({ quietFrom: null, quietTo: null }); else if (!on) saveSettings({ quietFrom: '22:00', quietTo: '06:00' }) }}
          options={[{ key: 'off', label: t('Off') }, { key: 'on', label: tc('switch', 'On') }]} />
        {on && (
          <div className="row-2" style={{ marginTop: 4 }}>
            <div className="field" style={{ margin: 0 }}><label>{t('Night from')}</label><input type="time" value={settings.quietFrom ?? ''} onChange={e => e.target.value && saveSettings({ quietFrom: e.target.value, quietTo: settings.quietTo })} /></div>
            <div className="field" style={{ margin: 0 }}><label>{t('Night to')}</label><input type="time" value={settings.quietTo ?? ''} onChange={e => e.target.value && saveSettings({ quietFrom: settings.quietFrom, quietTo: e.target.value })} /></div>
          </div>
        )}
        <div className="settings-row-sub">{on ? t('One schedule for the whole family. What it does is below.') : t('Set night hours to rest wall screens and hold reminders overnight.')}</div>
      </div>
      <h3 className="settings-subhead">{t('Wall screens')}</h3>
      {on && <div className="settings-row">
        <div style={{ flex: 1 }}><Switch checked={rest} onChange={() => saveSettings({ nightRest: !rest })} label={t('Rest at night')} id="night-rest-label" hint={t('Wall screens show the Night screen during night hours. A tap wakes one for five minutes.')} /></div>
      </div>}
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <NightRows value={look} onChange={saveLook} label={t('What they show')} />
        <div className="settings-row-sub">{on && rest
          ? t('Wall screens show this at night, and whenever the Night screen is started from the moon button or Home Assistant. A screen can pick its own under Night screen on this device.')
          : t('Wall screens show this whenever the Night screen is started from the moon button or Home Assistant. A screen can pick its own under Night screen on this device.')}</div>
        <GooglePhotosRows />
      </div>
      {on && rest && <QuietPinRow settings={settings} onSaved={onSaved} toast={toast} />}
      {on && <>
        <h3 className="settings-subhead">{t('Notifications')}</h3>
        <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <Switch checked={hold} onChange={() => saveSettings({ nightHoldReminders: !hold })} label={t('Hold reminders at night')} id="night-hold-label" />
          <div className="settings-row-sub">{hold ? t('Wait until morning: transition reminders, time cues, Live Activities, low battery alerts and the morning check-in reminder.') : t('Come through at night too: transition reminders, time cues, Live Activities, low battery alerts and the morning check-in reminder.')}</div>
          <div className="settings-row-sub">{t('Always come through: event reminders, medicine reminders, the evening goal check, daily summaries and messages.')}</div>
        </div>
      </>}
    </SummarySection>
  )
}

// ponytail: hand-kept list of NightRows' settings, so search finds them inside the sheet; add a row there, add it here.
const NIGHT_SCREEN_WORDS = [msg('What they show'), msg('Show clock'), msg('Clock position'), msg('Brightness'), msg('Change picture every'), msg('Google Photos')]

/** "10:00 PM–6:00 AM" in this device's time format. */
const nightHoursLabel = (s: Settings) => `${formatTime(s.quietFrom!)}–${formatTime(s.quietTo!)}`

/** For a device's Notifications card: that some reminders wait out the night, when they do. */
function nightHoldNote(s: Settings): string | null {
  return s.quietFrom && s.quietTo && s.nightHoldReminders !== false ? t('At night ({hours}) some reminders wait until morning: see Hold reminders at night, under Night.', { hours: nightHoursLabel(s) }) : null
}

/** Only on this device: the family's Night screen (default) or this screen's own, and a preview. */
function NightScreenSection() {
  const { settings } = useApp()
  const device = useDeviceAppearance()
  const own = ownsNight(device)
  const summary = own ? nightChips(nightFieldsFor(device, settings.nightLook), settings) : nightChips(familyNightFields(settings.nightLook), settings, true)
  const clear = { nightOwn: undefined, saverSources: undefined, saverEvery: undefined, saverBright: undefined, saverClock: undefined, clockPos: undefined }
  return (
    <SummarySection id="night-screen-on-this-device" title={t('Night screen on this device')} summary={summary} keywords={[t('Night screen'), ...NIGHT_SCREEN_WORDS.map(w => tm(w)), t('Preview Night screen')]}>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <div className="device-pref-row">
          <span>{t('Night screen')}</span>
          <Choose hideLabel label={t('Night screen')} value={own ? 'own' : ''} onChange={next => {
              if (next) { setDeviceAppearance({ ...device, ...clear, nightOwn: true, ...familyNightFields(settings.nightLook) }); announce(t('This screen picks its own Night screen')) }
              else { setDeviceAppearance({ ...device, ...clear }); announce(t("This screen follows the family's Night screen")) }
            }}
            options={[
              { value: '', label: t('Family’s choice') },
              { value: 'own', label: t('This screen’s own') },
            ]} />
        </div>
        {own
          ? <NightRows value={nightFieldsFor(device, settings.nightLook)} onChange={patch => setDeviceAppearance({ ...device, ...patch })} here />
          : <div className="settings-row-sub">{t('This screen shows what the family picked for wall screens. Parents change it under For the whole family → Night.')}</div>}
        <button className="btn btn-secondary saver-preview-btn" onClick={() => window.dispatchEvent(new Event(SAVER_PREVIEW_EVENT))}>{t('Preview Night screen')}</button>
        <div className="settings-row-sub">{t('Shows what this screen does overnight for 20 seconds. Tap or press Escape to end it. Only wall screens dim on their own: paired displays, and devices with Use as a wall screen on under This screen.')}</div>
      </div>
    </SummarySection>
  )
}

/** A Night screen's choices (the family's or one screen's). `here`: this screen's own, so the
 * notes can speak about this display. */
function NightRows({ value, onChange, here = false, label = t('Show') }: { value: NightFields; onChange: (patch: NightFields) => void; here?: boolean; label?: string }) {
  const { settings } = useApp()
  const sources = value.saverSources ?? []
  const toggle = (k: SaverSource) => {
    const next = sources.includes(k) ? sources.filter(x => x !== k) : SAVER_OPTIONS.map(o => o.key).filter(x => x === k || sources.includes(x))
    onChange({ saverSources: next.length ? next : undefined })
  }
  const hasDrawings = here && sources.includes('drawings')
  const [noDrawings, setNoDrawings] = useState(false)
  useEffect(() => {
    if (hasDrawings) countDrawings().then(n => setNoDrawings(n === 0)).catch(() => setNoDrawings(true))
  }, [hasDrawings])
  const serviceList = [sources.includes('art') && t('The Metropolitan Museum of Art (public-domain works)'), sources.includes('nature') && t('Lorem Picsum (free Unsplash photos)')].filter(Boolean)
  const services = serviceList.join(t(' and '))
  return <>
    <div className="settings-row-label" aria-hidden="true">{label}</div>
    <div className="chip-row" role="group" aria-label={label}>
      <button className={`chip ${sources.length === 0 ? 'active' : ''}`} aria-pressed={sources.length === 0} onClick={() => onChange({ saverSources: undefined })}>{t('Clock only')}</button>
      {SAVER_OPTIONS.filter(o => saverOffered(o.key, settings) || (o.key === 'google' && sources.includes('google'))).map(o => ( // photos off: nature pictures stand in (saverSources.ts)
        <button key={o.key} className={`chip ${sources.includes(o.key) ? 'active' : ''}`} aria-pressed={sources.includes(o.key)} onClick={() => toggle(o.key)}>{tm(o.label)}</button>
      ))}
    </div>
    {sources.length > 1 && <div className="settings-row-sub">{t('Takes turns between the ones you pick.')}</div>}
    {sources.includes('drawings') && !here && <div className="settings-row-sub">{t('Each screen shows the drawings made on it (Activities → Paint).')}</div>}
    {hasDrawings && noDrawings && <div className="settings-row-sub">{sources.length === 1 ? t('No drawings on this screen yet — open Activities → Paint. Until then it shows the clock.') : t('No drawings on this screen yet — open Activities → Paint.')}</div>}
    {services && <div className="settings-row-sub">{here
      ? (serviceList.length > 1 ? t("Pictures are fetched by this device directly from {services}; they will see this device's address.", { services }) : t("Pictures are fetched by this device directly from {services}; it will see this device's address.", { services }))
      : (serviceList.length > 1 ? t("Pictures are fetched by each screen directly from {services}; they will see the screen's address.", { services }) : t("Pictures are fetched by each screen directly from {services}; it will see the screen's address.", { services }))}</div>}
    {sources.includes('folder') && <div className="settings-row-sub">{t('Pictures from the photo folder on your Kinwall server. The name of the folder a picture is in shows as its caption.')}</div>}
    {sources.includes('google') && <div className="settings-row-sub">{t('Google Photos pictures come through your Kinwall server, which keeps only which photos to show, never the photos.')}</div>}
    {sources.length > 0 && <>
      <div className="settings-row-label" aria-hidden="true">{t('Change picture every')}</div>
      <Segmented label={t('Change picture every')} value={String(value.saverEvery ?? 5)} onChange={v => onChange({ saverEvery: v === '5' ? undefined : Number(v) })}
        options={[2, 5, 10, 20].map(m => ({ key: String(m), label: t('{n} min', { n: m }) }))} />
      <div className="settings-row-label" aria-hidden="true">{t('Brightness')}</div>
      <Segmented label={t('Brightness')} value={value.saverBright ?? 'low'} onChange={v => onChange({ saverBright: v === 'medium' ? 'medium' : undefined })}
        options={[{ key: 'low', label: t('Low') }, { key: 'medium', label: t('Medium') }]} />
      <Switch checked={value.saverClock !== false} onChange={() => onChange({ saverClock: value.saverClock === false ? undefined : false })} label={t('Show clock')} id={`saver-clock-label${here ? '-here' : ''}`} />
    </>}
    {(sources.length === 0 || value.saverClock !== false) && <>
      <div className="device-pref-row">
        <span>{t('Clock position')}</span>
        <Choose hideLabel label={t('Clock position')} value={value.clockPos ?? ''} onChange={next => onChange({ clockPos: (next || undefined) as ClockPos | undefined })} sheet
          options={CLOCK_POSITIONS.map(p => ({ value: p.key, label: tm(p.label) }))} />
      </div>
      <div className="settings-row-sub">{value.clockPos ? t('The clock stays put. Moves around protects the screen from burn-in.') : t('Every few minutes the clock fades to a new spot, so no pixels stay lit in one place.')}</div>
    </>}
  </>
}

/** Connecting Google Photos for the whole family (parent devices): Google's own sign-in, with a
 * code, then picking albums in Google Photos. Kept apart from Google Calendar. */
function GooglePhotosRows() {
  const { parentDevice, reloadCore, toast, settings } = useApp()
  const dialog = useDialog()
  const isPhone = useIsPhone()
  const [gp, setGp] = useState<GooglePhotos | null>(null)
  const [busy, setBusy] = useState(false)
  const device = useDeviceAppearance()
  const picked = !!settings.nightLook?.sources.includes('google')
  const state = gp?.state
  const lastState = useRef(settings.googlePhotos)
  useEffect(() => {
    if (!parentDevice) return
    let stop = false
    const load = () => api.getGooglePhotos(true).then(g => { if (!stop) setGp(g) }).catch(() => {})
    load()
    // While connecting, keep checking: the server asks Google no more often than Google allows.
    const id = state === 'signing-in' || state === 'choosing' ? setInterval(load, 3000) : undefined
    return () => { stop = true; clearInterval(id) }
  }, [parentDevice, state])
  useEffect(() => { if (state && state !== lastState.current) { lastState.current = state; reloadCore() } }, [state, reloadCore])
  if (!parentDevice || !gp || (!gp.available && state === 'off')) return null

  const run = async (f: () => Promise<GooglePhotos>) => {
    setBusy(true)
    try { setGp(await f()) } catch (e) { toast(e instanceof Error ? e.message : t("Couldn't reach Google Photos"), true) } finally { setBusy(false) }
  }
  // The web sign-in goes to Google's page in this tab, like Connect Google for Calendar. A wall screen
  // stays on the sheet instead, with Continue to Google (it finishes only in this browser).
  const wall = !!device.wallScreen
  const connect = () => run(async () => {
    const g = await api.connectGooglePhotos()
    if (g.authUrl && !wall && !MOCK) location.href = g.authUrl
    return g
  })
  const disconnect = async () => {
    if (!await dialog.confirm({ title: t('Disconnect Google Photos?'), body: t("Google Photos stops showing on every screen. Kinwall removes its device from your Google Photos, cancels its access to your Google account and forgets which photos to show. Your photos stay in Google Photos. Google Calendar isn't affected."), confirmLabel: t('Disconnect'), danger: true })) return
    run(api.disconnectGooglePhotos)
  }
  // Reconnecting an older connection, to show its account: start over (albums are picked again).
  const reconnect = async () => {
    if (!await dialog.confirm({ title: t('Reconnect Google Photos?'), body: t("You'll sign in to Google again and choose albums again. Until then, screens show your other picks."), confirmLabel: t('Reconnect') })) return
    run(async () => { await api.disconnectGooglePhotos(); const g = await api.connectGooglePhotos(); if (g.authUrl && !wall && !MOCK) location.href = g.authUrl; return g })
  }
  const qr = (value: string) => !isPhone && <div className="google-photos-qr"><QrCode value={value} size={value.length > 200 ? 220 : 148} /><div className="settings-row-sub">{t('Scan with your phone.')}</div></div>
  // Which Google account: the name and email on a parent's phone or computer; on a wall screen (a
  // shared, public spot) only an avatar, per Google's guidelines.
  const account = gp.account
  const who = account && (
    <div className="google-photos-account">
      <span className="google-photos-avatar" aria-hidden="true">{(account.name || account.email).charAt(0).toUpperCase()}</span>
      <span>
        <span className="settings-row-label">{t('Connected to Google Photos')}</span>
        {!wall && <span className="settings-row-sub">{account.name ? `${account.name} · ` : ''}{account.email}</span>}
      </span>
    </div>
  )
  return (
    <div className="google-photos">
      <div className="settings-row-label">{t('Google Photos')}</div>
      {MOCK && <div className="settings-row-sub">{t('Demo: this only pretends to connect. Nothing goes to Google.')}</div>}
      {(state === 'off' || state === 'reconnect' || state === 'refused') && <>
        {state === 'reconnect' && <div className="settings-row-sub google-photos-note" role="status">⚠️ {t('Google Photos stopped sharing with Kinwall, so screens show your other picks for now. Reconnect to bring it back.')}</div>}
        {state === 'refused' && <div className="settings-row-sub google-photos-note" role="alert">⚠️ {t("Google didn't allow Photos with this app. Google opens Photos only to its approved Photos partners; see the")} <a className="text-link" href={`${DOCS_URL}/self-hosting/configuration#google-photos`} target="_blank" rel="noopener">{t('Google Photos setup docs')}</a>.</div>}
        {state === 'off' && <>
          <div className="settings-row-sub">{t("Show photos from albums you choose in Google Photos on the family's screens. When you connect, Google asks you to let Kinwall:")}</div>
          <ul className="google-photos-scopes settings-row-sub">
            <li><b>{t('See the photos in albums you choose')}</b> {t('for Kinwall, to show them on the Night screen and the Board.')}</li>
            <li><b>{t('See your name and email')}</b>{t(', to show here which Google account is connected.')}</li>
          </ul>
          <div className="settings-row-sub">{t('Kinwall never changes, uploads or shares your photos, and keeps only which ones to show. This is separate from Google Calendar.')}</div>
        </>}
        <button className="btn btn-primary" disabled={busy} onClick={connect}>{state === 'off' ? t('Connect Google Photos') : state === 'reconnect' ? t('Reconnect Google Photos') : t('Try again')}</button>
      </>}
      {state === 'signing-in' && gp.authUrl && <>
        {/* Like Connect Google for Calendar: Google's page in this tab, back to this sheet after. */}
        <div className="settings-row-sub">{t('Sign in with the Google account that has your photos, then choose albums for Kinwall.')}</div>
        <a className="btn btn-primary" href={gp.authUrl} onClick={e => { if (!MOCK) return; e.preventDefault() }}>{t('Continue to Google')}</a>
        {/* No QR code: the sign-in finishes only in the browser that started it (routes/oauth.ts). */}
        <div className="settings-row-sub">{t('Sign-in finishes only on the device where you started it. To use a phone or computer instead, cancel here and connect from Settings there.')}</div>
        <div className="settings-row-sub" role="status">{t('Waiting for you to sign in…')}</div>
      </>}
      {state === 'signing-in' && gp.userCode && gp.verificationUrl && <>
        <div className="settings-row-sub">{t('On a phone or computer, go to')} <a className="text-link" href={gp.verificationUrl} target="_blank" rel="noreferrer">{gp.verificationUrl.replace(/^https:\/\/(www\.)?/, '')}</a> {t('and enter this code:')}</div>
        <div className="google-photos-code" aria-label={t('Code {code}', { code: gp.userCode.split('').join(' ') })}>{gp.userCode}</div>
        {qr(gp.verificationUrl)}
        <div className="settings-row-sub" role="status">{t('Waiting for you to sign in…')}</div>
      </>}
      {(state === 'choosing' || state === 'ready') && (who || <div className="settings-row-label">{t('Connected to Google Photos')}</div>)}
      {state === 'choosing' && <div className="settings-row-sub" role="status">{t('Waiting for you to choose albums in Google Photos…')}</div>}
      {state === 'ready' && <div className="settings-row-sub">{gp.photos !== undefined && `${tn(gp.photos, '{n} photo to show.', '{n} photos to show.')} `}{!picked && `${t('Pick Google Photos above to show them on wall screens.')} `}{t('Google Photos leaves out screenshots, blurry shots and very personal photos, and Kinwall shows photos only, not videos.')}</div>}
      {(state === 'choosing' || state === 'ready') && gp.settingsUri && <>
        <a className="btn btn-secondary" href={gp.settingsUri} target="_blank" rel="noreferrer">{state === 'choosing' ? t('Choose albums in Google Photos') : t('Change albums in Google Photos')}</a>
        {state === 'choosing' && qr(gp.settingsUri)}
      </>}
      {state === 'ready' && !account && <>
        <div className="settings-row-sub">{t("Connected before Kinwall showed the account. Reconnect to see which Google account it uses; you'll choose albums again.")}</div>
        <button className="link-btn google-photos-disconnect" disabled={busy} onClick={reconnect}>{t('Reconnect to show the account')}</button>
      </>}
      {state === 'signing-in' && <button className="link-btn google-photos-disconnect" disabled={busy} onClick={() => run(api.disconnectGooglePhotos)}>{t('Cancel')}</button>}
      {state !== 'off' && state !== 'signing-in' && <button className="btn btn-secondary google-photos-disconnect" disabled={busy} onClick={disconnect}>{t('Disconnect Google Photos')}</button>}
    </div>
  )
}

function ThisDisplaySection({ keyName }: { keyName?: string }) {
  const isPhone = useIsPhone()
  const { pref } = useNavMode()
  const { settings } = useApp()
  const device = useDeviceAppearance()
  return (
    <Section id="this-display" title={isPhone ? t('This phone') : t('This screen')} icon={<MonitorIcon width={16} height={16} />} summary={<SummaryChips chips={[
      ...(keyName ? [{ icon: '🔗', label: t('Paired as {name}', { name: keyName }) }] : []),
      { icon: '🧭', label: t('Navigation: {where}', { where: tm(NAV_PREF_OPTIONS.find(o => o.key === pref)!.label) }) },
      { icon: '🔍', label: device.screenScale ? t('Screen scale {n}%', { n: device.screenScale }) : t('Screen scale: auto') },
    ]} />}>
      {keyName !== undefined && (
        <div className="settings-row">
          <div className="settings-row-label">{t('Paired as {name}', { name: keyName || t('this screen') })}</div>
        </div>
      )}
      <h4 className="settings-subhead">{t("This screen's layout")}</h4>
      <ScreenFocusRows />
      <ScreenScaleRow />
      <StatusBarRow />
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <div className="settings-row-label" aria-hidden="true">{t('Navigation position')}</div>
        <Segmented label={t('Navigation position')} value={pref} onChange={setNavPref} options={NAV_PREF_OPTIONS.map(o => ({ ...o, label: tm(o.label) }))} disabled={isPhone} style={isPhone ? { opacity: 0.5 } : undefined} />
        <div className="settings-row-sub">{isPhone ? t('Phones use the bottom bar, or a side rail when turned sideways.') : t('Where the Calendar, Chores and Lists buttons sit.')}</div>
      </div>
      <h4 className="settings-subhead">{t('Wall-screen behavior')}</h4>
      <WallBehaviorRows display={keyName !== undefined} />
      <InstallRow />
      {appQuickSettingsTiles() && <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <div className="settings-row-label">{t('Add a Quick Settings tile')}</div>
        <div className="settings-row-sub">{t('A tile is a button in the panel you swipe down from the top of the screen, so you can use Kinwall without opening it. Android asks before adding it.')}</div>
        {settings.features.lists && <button className="btn btn-secondary" onClick={() => addAppTile('groceries')}>{t('Add to Groceries')}</button>}
        <button className="btn btn-secondary" onClick={() => addAppTile('night')}>{t('Night screen')}</button>
      </div>}
    </Section>
  )
}

/** Native storage keeps this display choice across reloads, sign-ins and server changes. */
function StatusBarRow() {
  const [hidden, setHidden] = useState(appStatusBarHidden)
  useEffect(() => {
    const update = () => setHidden(appStatusBarHidden())
    window.addEventListener('kinwallnative', update)
    return () => window.removeEventListener('kinwallnative', update)
  }, [])
  if (hidden === null) return null
  return <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
    <Switch checked={hidden} onChange={() => setAppStatusBarHidden(!hidden)} label={t('Hide status bar')} id="status-bar-label" hint={t('Hides the time, battery and signal icons at the top of the app. Only on this device.')} />

  </div>
}

/** How big the whole app is drawn here (screenScale.ts): Auto fits a 10" tablet to the tablet layout. */
function ScreenScaleRow() {
  const device = useDeviceAppearance()
  const auto = Math.round(screenScale(undefined, Math.min(screen.width, screen.height), device.cast) * 100)
  return (
    <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div className="device-pref-row">
        <span>{t('Screen scale')}</span>
        <Choose hideLabel label={t('Screen scale')} value={device.screenScale ?? ''} onChange={next => setDeviceAppearance({ ...device, screenScale: next || undefined })} sheet
          options={[
            { value: '', label: t('Auto ({n}%)', { n: auto }) },
            ...SCREEN_SCALES.map(p => ({ value: p, label: `${p}%` })),
          ]} />
      </div>
      <div className="settings-row-sub">{t('Makes everything on this screen smaller or bigger. Auto draws a 10" tablet a little smaller so it gets the tablet layout; other screens stay at 100%.')}</div>
    </div>
  )
}

/** Stuck-build reload, and unpairing for a display key. */
function TroubleshootSection({ keyName }: { keyName?: string }) {
  const dialog = useDialog()
  const unpair = async () => {
    if (!await dialog.confirm({ title: t('Unpair this device?'), body: t("You'll need to pair it again from a parent's phone or computer to use it here."), confirmLabel: t('Unpair'), danger: true })) return
    await clearKey()
    location.reload()
  }
  // For a Home Screen app stuck on an old build: iOS can keep the page alive in memory, and a plain
  // reload may be served from HTTP cache. Drop any Cache Storage / service workers, re-fetch the page
  // bypassing the cache, then load it under a fresh URL. Keeps the stored key and preferences.
  const [refreshing, setRefreshing] = useState(false)
  const hardReload = async () => {
    setRefreshing(true)
    try {
      if ('caches' in window) await Promise.all((await caches.keys()).map(k => caches.delete(k)))
      // Don't unregister the service worker - it's what push notifications run through. Just make
      // sure it's re-checked for an update instead.
      if ('serviceWorker' in navigator) await Promise.all((await navigator.serviceWorker.getRegistrations()).map(r => r.update().catch(() => {})))
      await fetch(location.pathname, { cache: 'reload' })
    } catch { /* best effort - reload regardless */ }
    const url = new URL(location.href)
    url.searchParams.set('v', Date.now().toString(36))
    location.replace(url.toString())
  }
  return (
    <Section id="troubleshooting" title={t('Troubleshooting')}>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <button className="btn btn-secondary" onClick={hardReload} disabled={refreshing}>{refreshing ? t('Reloading…') : t('Clear cache and reload')}</button>
        <div className="settings-row-sub">{t('Loads the latest version of Kinwall if this device seems stuck on an old one. You stay signed in.')}</div>
      </div>
      {inNativeApp() ? (
        <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <button className="btn btn-danger" onClick={async () => {
            if (!await dialog.confirm({ title: t('Sign out of the app?'), body: t('You can sign in again with your passkey, or pair with a code.'), confirmLabel: t('Sign out'), danger: true })) return
            clearKey() // the app ends its sign-in and shows its own sign-in screen
          }}>{t('Sign out')}</button>
          <div className="settings-row-sub">{t('Signs this app out of Kinwall. An app signed in with a passkey is also removed from Connected apps.')}</div>
        </div>
      ) : keyName !== undefined && (
        <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <button className="btn btn-danger" onClick={unpair}>{t('Unpair this device')}</button>
          <div className="settings-row-sub">{t("Clears the key stored on this device and returns to the pairing screen. This doesn't revoke the key. A parent can do that under Settings → Access → Paired devices.")}</div>
        </div>
      )}
    </Section>
  )
}

function MembersSection({ members, onChanged, toast, canManage = true }: { members: Member[]; onChanged: () => void; toast: (m: string, persist?: boolean) => void; canManage?: boolean }) {
  const [edit, setEdit] = useState<Member | 'new' | null>(null)
  const [atCheckIn, setAtCheckIn] = useState(false)
  return (
    <>
    <Section id="members" title={t('Members')}>
      <div className="member-row-list">
        {helpersLast(members).map(m => (
          <div key={m.id} className="member-list-item" {...pressable(() => setEdit(m))} aria-label={m.helper ? t('Edit {name}, a helper', { name: m.name }) : t('Edit {name}', { name: m.name })}>
            <Face m={m} aria-hidden="true" />
            <div className="name">{m.name}{m.helper && <span className="settings-row-sub"> · {t('Helper')}</span>}</div>
          </div>
        ))}
        {canManage && <button className="add-row-btn" onClick={() => setEdit('new')}><PlusIcon width={20} height={20} />{t('Add member')}</button>}
      </div>
      <ColorClashNote members={members} canManage={canManage} onChanged={onChanged} toast={toast} />
      {edit && (
        <MemberEditSheet member={edit === 'new' ? null : edit} canDelete={canManage} onClose={() => { setEdit(null); setAtCheckIn(false) }}
          onSaved={() => { setEdit(null); setAtCheckIn(false); onChanged() }} toast={toast} startAtCheckIn={atCheckIn} />
      )}
    </Section>
    {canManage && <CheckInsSection members={members} onChanged={onChanged} toast={toast} onEdit={m => { setAtCheckIn(true); setEdit(m) }} />}
    </>
  )
}

/** Check-ins, in one place: the day's check-in points (family) and each person's check-in questions
 * (set on their own sheet, which Change opens at that part). Hidden while Check-ins are off. */
function CheckInsSection({ members, onChanged, toast, onEdit }: { members: Member[]; onChanged: () => void; toast: (m: string, persist?: boolean) => void; onEdit: (m: Member) => void }) {
  const { settings } = useApp()
  if (!settings.features.checkIns) return null
  const save = async (patch: Partial<Settings>) => {
    try { await api.updateSettings(patch); onChanged() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  const people = members.filter(m => m.kind !== 'pet' && !m.helper)
  const asked = (m: Member) => {
    const tc = m.tempCheck
    if (!tc?.on) return [t('Questions off')]
    return [tc.sleep && t('Sleep'), tc.feelings && t('Feelings'), tc.goal && t('Goal'), tc.goal && tc.evening && t('Evening goal check'), tc.battery && t('Energy battery')].filter(Boolean) as string[]
  }
  return (
    <Section id="check-ins" title={t('Check-ins')} keywords={[t('Check-in points'), t('Check-in questions')]}>
      <p className="settings-row-sub">{t('A check-in closes each person’s day: a few quick questions, if they’re on, then “I’m all caught up” for the day’s points.')}</p>
      {settings.features.chores && <div className="settings-row">
        <div>
          <div className="settings-row-label">{t('Check-in points')}</div>
          <div className="settings-row-sub">{t('Reading your day to the end and tapping "I\'m all caught up" earns these, once a day.')}</div>
        </div>
        <Choose hideLabel label={t('Check-in points')} value={settings.checkInPoints} onChange={next => save({ checkInPoints: next })}
          options={[0, 1, 2, 3, 5, 10].map(n => ({ value: n, label: n === 0 ? t('Off') : tn(n, '{n} point', '{n} points') }))} />
      </div>}
      <div className="settings-row-label checkin-people-title">{t('Check-in questions')}</div>
      {people.map(m => (
        <div key={m.id} className="checkin-person">
          <div className="checkin-person-main">
            <div className="settings-row-label"><Face m={m} aria-hidden="true" /> {m.name}</div>
            <ul className="chip-row checkin-chips" aria-label={t("{name}'s check-in questions", { name: m.name })}>
              {asked(m).map(x => <li key={x} className="chip chip-static">{x}</li>)}
            </ul>
          </div>
          <button type="button" className="btn btn-secondary checkin-change" onClick={() => onEdit(m)} aria-label={t("Change {name}'s check-in questions", { name: m.name })}>{t('Change')}</button>
        </div>
      ))}
    </Section>
  )
}

type MemberKind = 'kid' | 'grownup' | 'helper' | 'pet'
const kindOf = (m: Member | null): MemberKind => m?.kind === 'pet' ? 'pet' : m?.helper ? 'helper' : m?.grownUp ? 'grownup' : 'kid'

function MemberEditSheet({ member, canDelete, onClose, onSaved, toast, startAtCheckIn = false }: { member: Member | null; canDelete: boolean; onClose: () => void; onSaved: () => void; toast: (m: string, persist?: boolean) => void; startAtCheckIn?: boolean }) {
  const dialog = useDialog()
  const { settings, settings: { features: { checkIns } }, members } = useApp() // checkIns off: check-in questions and the journal are hidden (their settings are kept)
  const live = member && (members.find(m => m.id === member.id) ?? member) // its picture changes on its own sheet, saved at once
  const [picking, setPicking] = useState(false)
  const [transitions, setTransitions] = useState<TransitionReminders>(member?.transitionReminders ?? { on: false, minutes: [], repeat: null, leaveBy: true })
  const [name, setName] = useState(member?.name ?? '')
  const [color, setColor] = useState(member?.color ?? MEMBER_PALETTE[0])
  const [avatar, setAvatar] = useState(member?.avatar ?? MEMBER_EMOJI[0])
  // Birthday: a date input always needs a year, so "don't know the year" keeps a placeholder one
  // (2000, a leap year: Feb 29 still fits) and saves --MM-DD.
  const [bday, setBday] = useState(member?.birthday?.replace(/^--/, '2000-') ?? '')
  const [noYear, setNoYear] = useState(!!member?.birthday?.startsWith('--'))
  const [birthdayMessage, setBirthdayMessage] = useState(member?.birthdayMessage ?? '')
  const [birthdayPreview, setBirthdayPreview] = useState(false)
  const birthday = !bday ? null : noYear ? `--${bday.slice(5)}` : bday
  // Kid, grown-up or helper (family.ts): a helper is stored as a grown-up.
  const [kind, setKind] = useState<MemberKind>(kindOf(member))
  const grownUp = kind === 'grownup' || kind === 'helper'
  const [petType, setPetType] = useState(member?.petType ?? 'dog')
  const [caregiverIds, setCaregiverIds] = useState<string[]>(member?.caregiverIds ?? [])
  const [looksAfter, setLooksAfter] = useState<string[]>(member?.looksAfter ?? [])
  const kids = members.filter(m => m.kind !== 'pet' && !m.grownUp && !m.helper && m.id !== member?.id)
  const [needsApproval, setNeedsApproval] = useState(!!member?.needsApproval)
  const [seesFamily, setSeesFamily] = useState(member ? !!member.seesFamily : false)
  const [tempCheck, setTempCheck] = useState<TempCheckSettings>({ ...TEMP_CHECK_OFF, ...member?.tempCheck })
  const [language, setLanguage] = useState<Lang | null>(member?.language ?? null)
  const save = async () => {
    if (!name.trim() || !isValidAvatar(avatar)) return
    try {
      // Transition reminders are a parent's setting: only sent from a device that may manage members.
      // The message only when it changed, so a longer one saved before the limit was counted this way stays until edited.
      const message = birthdayMessage !== (member?.birthdayMessage ?? '') ? { birthdayMessage: birthdayMessage.trim() || null } : {}
      const extra = canDelete ? kind === 'pet' ? { ...message, kind: 'pet' as const, petType, caregiverIds } : { ...message, transitionReminders: transitions, grownUp, helper: kind === 'helper', ...(kind === 'helper' ? { looksAfter } : {}), needsApproval: needsApproval && !grownUp, seesFamily, tempCheck, language } : {}
      if (member) await api.updateMember(member.id, { name: name.trim(), color, avatar, birthday, ...extra })
      else await api.createMember({ name: name.trim(), color, avatar, birthday, ...extra })
      onSaved()
    } catch (e) {
      // Refused (e.g. only Alex can mark Alex as a kid): nothing was saved, so the switch shows what's true again.
      if (member && e instanceof ApiError && e.status === 403) setKind(kindOf(member))
      toast(e instanceof ApiError ? e.message : t('Could not save member'), true)
    }
  }
  const del = async () => {
    if (!member) return
    if (!await dialog.confirm({ title: t('Delete “{name}”?', { name: member.name }), body: member.kind === 'pet' ? t('Their care chores and jobs stay. Their medicines and dose history are deleted.') : t('Their chores and tags are unassigned. Their books, memories and health visits are kept under their name.'), confirmLabel: t('Delete'), danger: true })) return
    try { await api.deleteMember(member.id); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not delete member'), true) }
  }
  return (
    <Sheet title={member ? t('Edit {name}', { name: member.name }) : t('Add member')} onClose={onClose}
      actions={<><button className="btn btn-primary" onClick={save} disabled={!name.trim() || !isValidAvatar(avatar) || kind === 'pet' && !caregiverIds.length}>{t('Save')}</button></>}>
      <div className="field"><label>{t('Name')}</label><input type="text" value={name} onChange={e => setName(e.target.value)} autoFocus={!member} /></div>
      <div className="field">
        <label>{t('Color')}</label>
        <div className="color-swatch-row">
          {MEMBER_PALETTE.map(c => <button key={c} className={`color-swatch ${color === c ? 'active' : ''}`} aria-pressed={color === c} style={{ background: c }} onClick={() => setColor(c)} aria-label={colorName(c)} />)}
          <CustomColorSwatch value={color} presets={MEMBER_PALETTE} onChange={hex => setColor(hex)} label={t('Custom member color')} />
        </div>
        <ColorClashHint color={color} memberId={member?.id ?? null} onPick={setColor} />
      </div>
      <AvatarPicker value={avatar} onChange={setAvatar} />
      {live && (
        <div className="field">
          <label>{t('Picture')}</label>
          <div className="picture-row">
            <Face m={{ ...live, color, avatar }} className="snap-avatar" aria-hidden="true" />
            <button type="button" className="btn btn-secondary" onClick={() => setPicking(true)}>{live.picture ? t('Change picture') : t('Add a picture')}</button>
          </div>
          <p className="field-hint">{t('A family photo, a drawing or a new photo, instead of the emoji. The emoji stays as the backup.')}</p>
          {picking && <PictureSheet member={live} onClose={() => setPicking(false)} />}
        </div>
      )}
      {canDelete && (
        <div className="field">
          <label id="member-kind-label">{t('Who is this?')}</label>
          <Choose sheet hideLabel aria-labelledby="member-kind-label" aria-describedby="member-kind-hint" label={t('Who is this?')} value={kind} disabled={!!member && member.kind === 'pet'}
            onChange={k => { setKind(k as MemberKind); setSeesFamily(k === 'grownup') }}
            options={[{ value: 'kid', label: t('Kid') }, { value: 'grownup', label: t('Grown-up') }, { value: 'helper', label: t('Helper') }, ...(!member || member.kind === 'pet' ? [{ value: 'pet', label: t('Pet') }] : [])]} />
          <p className="field-hint" id="member-kind-hint">{kind === 'pet' ? t('A family pet. People look after them; pets never sign in or earn points.') : kind === 'helper'
            ? t('A nanny, sitter or housekeeper. Things for the whole family don’t include them, and grown-ups-only things stay private. They get no points or rewards.')
            : kind === 'grownup' ? t('Parents and other adults: their chores never wait for an OK.') : t('Kids get routines, points and rewards.')}</p>
        </div>
      )}
      {canDelete && kind === 'pet' && <>
        <Choose sheet label={t('Pet type')} value={petType} onChange={value => setPetType(value as NonNullable<Member['petType']>)} options={[{ value: 'dog', label: t('Dog') }, { value: 'cat', label: t('Cat') }, { value: 'fish', label: t('Fish') }, { value: 'bird', label: t('Bird') }, { value: 'smallAnimal', label: t('Small animal') }, { value: 'reptile', label: t('Reptile') }, { value: 'other', label: t('Other') }]} />
        <div className="field"><label htmlFor="pet-caregivers">{t('Grown-up caregivers')}</label>
          <PickField id="pet-caregivers" label={t('Grown-up caregivers')} multiple none={t('Nobody yet')} value={caregiverIds} onChange={setCaregiverIds}
            options={members.filter(m => m.kind !== 'pet' && m.grownUp && !m.helper).map(m => ({ value: m.id, label: m.name, lead: <Face m={m} /> }))}
            aria-describedby="pet-caregivers-hint" />
          <p className="field-hint" id="pet-caregivers-hint">{t('Choose at least one grown-up. Medicine reminders go to their own parent devices.')}</p></div>
      </>}
      {canDelete && kind === 'helper' && (
        <div className="field">
          <label id="member-looks-after-label">{t('Looks after')}</label>
          <div className="chip-row" role="group" aria-labelledby="member-looks-after-label">
            {kids.map(k => (
              <button key={k.id} type="button" className={`chip ${looksAfter.includes(k.id) ? 'active' : ''}`} aria-pressed={looksAfter.includes(k.id)} style={{ ['--chip-color' as string]: k.color }}
                onClick={() => setLooksAfter(ids => ids.includes(k.id) ? ids.filter(x => x !== k.id) : [...ids, k.id])}><ChipFace m={k} /> {k.name}</button>
            ))}
          </div>
          <p className="field-hint">{kids.length ? t('Their phone shows these kids’ events, chores, lists, meals and school runs too, and reminds them about their events and pickups.') : t('Add a kid to the family first.')}</p>
        </div>
      )}
      {canDelete && kind !== 'pet' && (
        <div className="field">
          <label htmlFor="member-language">{t('Language')}</label>
          <Choose hideLabel label={t('Language')} id="member-language" value={language ?? ''} onChange={next => setLanguage(LANGUAGES.find(l => l.key === next)?.key ?? null)} sheet
            options={[
              { value: '', label: t("🏠 Use the family's ({language})", { language: languageName(pickLang({ family: settings.language })) }) },
              ...LANGUAGES.map(l => ({ value: l.key, label: l.label, lang: l.key })),
            ]} />
          <p className="field-hint">{t('Kinwall uses this language on their own devices and in the activities they play. They can change it on their own device too.')}</p>
        </div>
      )}
      <div className="field">
        <label htmlFor="member-birthday">{t('Birthday')} <span className="settings-row-sub">{t('(optional — shows 🎂 in snapshots)')}</span></label>
        <input id="member-birthday" type="date" value={bday} max={noYear ? undefined : new Date().toISOString().slice(0, 10)} onChange={e => setBday(e.target.value)} />
      </div>
      {bday && (
        <Switch checked={noYear} onChange={() => setNoYear(v => !v)} label={t("I don't know the year")} id="member-birthday-noyear" />
      )}
      {canDelete && <div className="field">
        <label htmlFor="member-birthday-message">{t('Birthday message')}</label>
        <textarea id="member-birthday-message" value={birthdayMessage} onChange={e => setBirthdayMessage(e.target.value)} maxLength={200} rows={3}
          placeholder={t('Hope your day is full of your favorite things.')} aria-describedby="birthday-message-hint birthday-message-count" />
        <p className="field-hint" id="birthday-message-hint">{t('Optional. Leave empty for the default greeting. This message appears each birthday until you change it.')}</p>
        <div className="birthday-message-actions">
          <span className="field-hint" id="birthday-message-count">{t('{count} of 200 characters', { count: birthdayMessage.length })}</span>
          <button type="button" className="btn btn-secondary" onClick={() => setBirthdayPreview(true)}>{t('Preview')}</button>
        </div>
        {birthdayPreview && <BirthdayCard member={{ name: name.trim() || t('this person'), color, avatar, picture: live?.picture }} message={birthdayMessage} onClose={() => setBirthdayPreview(false)} />}
      </div>}
      {canDelete && kind === 'kid' && <>
      <Switch checked={needsApproval} onChange={() => setNeedsApproval(v => !v)} label={t("Their chores need a parent's OK")} id="member-needs-approval" />
      <p className="field-hint">{t("Chores they tick on a wall screen or their own device wait for a parent to approve before the points count. A chore's own setting wins.")}</p>
      </>}
      {canDelete && kind !== 'pet' && <>
      <Switch checked={seesFamily} onChange={() => setSeesFamily(v => !v)} label={t('Their own devices show the whole family')} id="member-sees-family" />
      <p className="field-hint">{kind === 'helper' && !seesFamily ? t('Off: their phone shows only their own events, chores and lists, and those of the kids they look after.') : t("Their paired phone or tablet shows everyone's events, chores and lists, not just theirs. It still does things only as them, and it can't change settings.")}</p>
      </>}
      {canDelete && kind !== 'pet' && <TransitionRemindersField name={name.trim() || t('this person')} value={transitions} onChange={setTransitions} />}
      {canDelete && kind !== 'pet' && checkIns && kind !== 'helper' && <TempCheckField member={member} name={name.trim() || t('this person')} value={tempCheck} onChange={setTempCheck} toast={toast} scrollTo={startAtCheckIn} />}
      {canDelete && kind !== 'pet' && checkIns && member && !member.grownUp && <PrivateJournalField member={member} toast={toast} />}
      {canDelete && kind !== 'pet' && member && <NewscastMemberField member={member} toast={toast} />}
      {member && canDelete && <div className="sheet-danger-zone"><button type="button" className="link-btn link-danger" onClick={del}>{t('Delete “{name}”…', { name: member.name })}</button></div>}
    </Sheet>
  )
}

/** Newscast, per person (saved right away): featured or not, and posting on or paused for now. */
function NewscastMemberField({ member, toast }: { member: Member; toast: (m: string, persist?: boolean) => void }) {
  const { settings, reloadCore } = useApp()
  if (settings.features.newscast === false) return null
  const featured = !(settings.newscastNotFeatured ?? []).includes(member.id)
  const posting = !(settings.newscastPostingPaused ?? []).includes(member.id)
  const set = async (key: 'newscastNotFeatured' | 'newscastPostingPaused', off: boolean) => {
    const rest = (settings[key] ?? []).filter(id => id !== member.id)
    try { await api.updateSettings({ [key]: off ? [...rest, member.id] : rest }); reloadCore(); toast(t('Saved')) }
    catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't change that"), true) }
  }
  return (
    <div className="field">
      <Switch checked={featured} onChange={() => set('newscastNotFeatured', featured)} label={t('Featured in Newscast')} id="member-news-featured" />
      <div className="settings-row-sub">{featured ? t("{name}'s chores, rewards, photos, books, memories and birthday show in Newscast.", { name: member.name }) : t("None of {name}'s chores, rewards, photos, books, memories or birthday show. Their own posts still do.", { name: member.name })}</div>
      <Switch checked={posting} onChange={() => set('newscastPostingPaused', posting)} label={t('Can post in Newscast')} id="member-news-posting" />
      <div className="settings-row-sub">{posting ? t('{name} can share announcements.', { name: member.name }) : t('Posting is paused for {name}. They still see Newscast and react; turn it back on any time.', { name: member.name })}</div>
    </div>
  )
}

/** A parent lets a kid keep a private journal (saved right away, noted in Security activity and on the kid's own devices).
 * Grown-ups' journals are private by default and they decide on their own device. */
function PrivateJournalField({ member, toast }: { member: Member; toast: (m: string, persist?: boolean) => void }) {
  const { reloadCore } = useApp()
  const [allowed, setAllowed] = useState(!!member.privateJournal?.allowed)
  const change = async (next: boolean) => {
    try { setAllowed((await api.setJournalPrivacy(member.id, { allowed: next })).allowed); reloadCore(); toast(t('Saved')) }
    catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't change that"), true) }
  }
  return (
    <div className="field">
      <Switch checked={allowed} onChange={() => change(!allowed)} label={t('Let {name} keep a private journal', { name: member.name })} id="member-private-journal" />
      <div className="settings-row-sub">{allowed
        ? member.privateJournal?.on
          ? t("{name} can turn it on from their own device. Then you see their mood, not what they write. It's on now.", { name: member.name })
          : t('{name} can turn it on from their own device. Then you see their mood, not what they write.', { name: member.name })
        : t("Off: parent devices can read {name}'s journal. Turning this off later keeps entries already private.", { name: member.name })}</div>
    </div>
  )
}

/** A member's check-in: their questions at the end of the day, their own feelings (to remove one), and the
 * family's check-in points shown for reference (set in Family → Check-ins). */
function TempCheckField({ member, name, value, onChange, toast, scrollTo = false }: { member: Member | null; name: string; value: TempCheckSettings; onChange: (t: TempCheckSettings) => void; toast: (m: string, persist?: boolean) => void; scrollTo?: boolean }) {
  const { settings } = useApp()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (scrollTo) box.current?.scrollIntoView({ block: 'start' }) }, [scrollTo])
  const set = (patch: Partial<TempCheckSettings>) => onChange({ ...value, ...patch })
  const [custom, setCustom] = useState<string[]>([])
  const savedOn = !!member?.tempCheck?.on // their list can change once the questions are saved on
  useEffect(() => {
    if (member && savedOn) api.getTempCheck(member.id).then(tc => setCustom(tc.custom ?? [])).catch(() => {})
  }, [member, savedOn])
  const remove = async (f: string) => {
    if (!member) return
    try { setCustom((await api.putTempCheck(member.id, { custom: custom.filter(x => x !== f) })).custom ?? []); toast(t('Removed: {name}', { name: f })) }
    catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't remove that"), true) }
  }
  const row = (key: 'sleep' | 'feelings' | 'goal' | 'showGoal' | 'evening' | 'journal' | 'battery', label: string) => (
    <Switch checked={!!value[key]} onChange={() => set({ [key]: !value[key] })} label={label} id={`member-tc-${key}`} key={key} />
  )
  return (
    <div className="field member-checkin" ref={box}>
      <div className="settings-row-label member-checkin-title">{t('Check-in')}</div>
      {settings.features.chores && <ul className="chip-row checkin-chips" aria-label={t('Check-in points')}>
        <li className="chip chip-static chip-family">🏠 {settings.checkInPoints ? tn(settings.checkInPoints, 'Check-in: +{n} point a day', 'Check-in: +{n} points a day') : t('Check-in points off')}</li>
      </ul>}
      <Switch checked={value.on} onChange={() => set({ on: !value.on })} label={t('Check-in questions')} id="member-tc-label" />
      <div className="settings-row-sub">{t("A few quick questions at the end of {name}'s day, just before “I’m all caught up”. Sleep and feelings are kept private and encrypted; a shared wall shows only that they answered.", { name })}</div>
      {value.on && <>
        {row('sleep', t('How did you sleep?'))}
        {row('feelings', t('How are you feeling?'))}
        {row('goal', t('Goal for today'))}
        {value.goal && row('showGoal', t('Show the goal on the Board'))}
        {value.goal && row('evening', t('Evening goal check'))}
        {value.goal && value.evening && <>
          <div className="settings-row">
            <div>
              <div className="settings-row-label" id="member-tc-time">{t('Ask at')}</div>
              <div className="settings-row-sub">{t('"Did you finish your goal?" on {name}\'s devices and their day, until midnight.', { name })}</div>
            </div>
            <Choose hideLabel label={t('Ask at')} aria-labelledby="member-tc-time" value={value.eveningTime} onChange={next => set({ eveningTime: next })} sheet
              options={EVENING_TIMES.map(tm => ({ value: tm, label: formatTime(tm) }))} />
          </div>
          {row('journal', t('Keep answers in the journal'))}
          <div className="settings-row-sub">{value.journal ? t("What helped, what got in the way and next time go in {name}'s journal.", { name }) : t('Only yes, partly or not today is kept, never the notes.')}</div>
        </>}
        {row('battery', t('Energy battery'))}
        <div className="settings-row-sub">{t('A rough daily guess at {name}\'s energy from sleep, feelings and how full the day is, with a heads-up before heavy days on {name}\'s devices, and a "How drained do you feel?" each evening that tunes it. Private to {name} and parents.', { name })}</div>
        {custom.length > 0 && (
          <div className="settings-row">
            <div>
              <div className="settings-row-label">{t("{name}'s own feelings", { name })}</div>
              <div className="settings-row-sub">{custom.join(', ')}</div>
            </div>
            <Choose hideLabel label={t("Remove one of {name}'s feelings", { name })} value={''} onChange={next => next && remove(next)} sheet
              options={[
                { value: '', label: t('Remove…') },
                ...custom.map(f => ({ value: f, label: f })),
              ]} />
          </div>
        )}
        {member && savedOn && (
          <div className="settings-row">
            <div>
              <div className="settings-row-label">{t('Insights')}</div>
              <div className="settings-row-sub">{t("Patterns in {name}'s check-ins, next to chores and busy days. Private to {name} and parents.", { name })}</div>
            </div>
            <a className="btn btn-secondary profile-link" href={`#/insights/${member.id}`}>{t('Open insights')}</a>
          </div>
        )}
      </>}
    </div>
  )
}

/** settingsSummary.ts transitionRemindersSummary for reminders that are on, in the current language. */
function transitionLine(v: TransitionReminders): string {
  if (!v.minutes.length && !v.repeat) return t('On, no times picked yet')
  const list = new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format([...v.minutes].sort((a, b) => b - a).map(String))
  const at = v.minutes.length ? t('At {list} min', { list }) : ''
  const w = !v.repeat ? at
    : at ? t('{at}, plus every {every} min in the last {within}', { at, every: v.repeat.every, within: v.repeat.within })
    : t('Every {every} min in the last {within} min', { every: v.repeat.every, within: v.repeat.within })
  return v.leaveBy ? t("{reminders} · counts down to leaving when there's travel time", { reminders: w }) : w
}

/** A member's transition reminders: pushes to their own phone or tablet before their events. */
function TransitionRemindersField({ name, value, onChange }: { name: string; value: TransitionReminders; onChange: (t: TransitionReminders) => void }) {
  const set = (patch: Partial<TransitionReminders>) => onChange({ ...value, ...patch })
  return (
    <div className="field">
      <Switch checked={value.on} onChange={() => set(value.on ? { on: false } : { on: true, ...(value.minutes.length || value.repeat ? {} : { minutes: [30], repeat: { every: 5, within: 15 } }) })} label={t('Transition reminders')} id="member-transitions-label" />
      <div className="settings-row-sub">{value.on ? transitionLine(value) : t("Extra heads-ups before {name}'s events, sent to devices that belong to {name}. Helpful when switching activities is hard.", { name })}</div>
      {value.on && (
        <>
          <MinutesPicker idBase="member-transitions" label={t('Transition reminder times')} presets={[60, 30, 15, 10, 5]} minutes={value.minutes} repeat={value.repeat} minEvery={5} repeatDefault={{ every: 5, within: 15 }}
            onChange={(minutes, repeat) => set({ minutes, repeat })} />
          <Switch checked={value.leaveBy} onChange={() => set({ leaveBy: !value.leaveBy })} label={t('Count down to leaving')} id="member-transitions-leave-label" />
          <div className="settings-row-sub">{t('When an event has travel time, reminders count to the time to leave ("Leave for Soccer in 5 minutes"). They go to phones and tablets set up as {name}\'s under Settings → Access, with notifications on. Held at night, unless the family turns that off under Night.', { name })}</div>
        </>
      )}
    </div>
  )
}

function CategoriesSection({ categories, onChanged, toast, canManage = true }: { categories: Category[]; onChanged: () => void; toast: (m: string, persist?: boolean) => void; canManage?: boolean }) {
  const [edit, setEdit] = useState<Category | null>(null)
  const [draft, setDraft] = useState<Partial<Category> | null>(null) // non-null while creating (blank, or preset-prefilled)
  const [showPresets, setShowPresets] = useState(false)
  const sorted = [...categories].sort((a, b) => a.sort - b.sort)

  const move = async (id: string, dir: -1 | 1) => {
    const idx = sorted.findIndex(c => c.id === id)
    const swapWith = idx + dir
    if (swapWith < 0 || swapWith >= sorted.length) return
    const ids = sorted.map(c => c.id)
    const tmp = ids[idx]; ids[idx] = ids[swapWith]; ids[swapWith] = tmp
    try { await api.reorderCategories(ids); onChanged() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not reorder categories'), true) }
  }

  return (
    <Section id="categories" title={t('Categories')}>
      <div className="member-row-list">
        {/* Changing categories is for parent devices (auth.ts); a wall screen or kid's device just sees them. */}
        {!canManage && sorted.map(c => (
          <div key={c.id} className="member-list-item">
            <div className="member-avatar-sm" aria-hidden="true" style={{ background: c.color, color: inkFor(c.color) }}>{c.emoji ?? '🏷️'}</div>
            <div className="name">{c.name}{c.keywords.length > 0 && <div className="settings-row-sub">{c.keywords.join(', ')}</div>}</div>
          </div>
        ))}
        {!canManage && sorted.length === 0 && <div className="settings-row-sub">{t("No categories yet. Add them from a parent's device.")}</div>}
        {canManage && sorted.map((c, i) => (
          <div key={c.id} className="member-list-item" onClick={() => setEdit(c)}>
            <div className="member-avatar-sm" aria-hidden="true" style={{ background: c.color, color: inkFor(c.color) }}>{c.emoji ?? '🏷️'}</div>
            {/* The name is the keyboard/screen-reader button; the row stays tappable around it. */}
            <button type="button" className="name plain-btn" onClick={e => { e.stopPropagation(); setEdit(c) }} aria-label={c.keywords.length ? t('Edit {name}, keywords {keywords}', { name: c.name, keywords: c.keywords.join(', ') }) : t('Edit {name}', { name: c.name })}>
              {c.name}
              {c.keywords.length > 0 && <div className="settings-row-sub">{c.keywords.join(', ')}</div>}
            </button>
            <div className="cal-actions" onClick={e => e.stopPropagation()}>
              <button className="icon-btn" disabled={i === 0} onClick={() => move(c.id, -1)} aria-label={t('Move {name} up', { name: c.name })}>↑</button>
              <button className="icon-btn" disabled={i === sorted.length - 1} onClick={() => move(c.id, 1)} aria-label={t('Move {name} down', { name: c.name })}>↓</button>
            </div>
          </div>
        ))}
        {canManage && !showPresets && <button className="add-row-btn" onClick={() => setShowPresets(true)}><PlusIcon width={20} height={20} />{t('Add category')}</button>}
        {showPresets && (
          <div className="chip-row" style={{ marginTop: 8 }}>
            {CATEGORY_PRESETS.map(p => (
              <button key={p.name} className="chip" onClick={() => { setShowPresets(false); setDraft({ name: tm(p.name), emoji: p.emoji, keywords: p.keywords }) }}>
                {p.emoji} {tm(p.name)}
              </button>
            ))}
            <button className="chip" onClick={() => { setShowPresets(false); setDraft({}) }}>{tc('category', 'Custom')}</button>
          </div>
        )}
      </div>
      {(edit || draft) && (
        <CategoryEditSheet category={edit} initial={draft ?? undefined}
          onClose={() => { setEdit(null); setDraft(null) }}
          onSaved={() => { setEdit(null); setDraft(null); onChanged() }} toast={toast} />
      )}
    </Section>
  )
}

function CategoryEditSheet({ category, initial, onClose, onSaved, toast }: {
  category: Category | null; initial?: Partial<Category>; onClose: () => void; onSaved: () => void; toast: (m: string, persist?: boolean) => void
}) {
  const dialog = useDialog()
  const base = category ?? initial ?? {}
  const [name, setName] = useState(base.name ?? '')
  const [emoji, setEmoji] = useState(base.emoji ?? CATEGORY_EMOJI[0])
  const [color, setColor] = useState(base.color ?? MEMBER_PALETTE[0])
  const [keywordsText, setKeywordsText] = useState((base.keywords ?? []).join(', '))

  const save = async () => {
    if (!name.trim()) return
    const keywords = keywordsText.split(',').map(k => k.trim()).filter(Boolean)
    try {
      if (category) await api.updateCategory(category.id, { name: name.trim(), emoji, color, keywords })
      else await api.createCategory({ name: name.trim(), emoji, color, keywords })
      onSaved()
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save category'), true) }
  }
  const del = async () => {
    if (!category) return
    if (!await dialog.confirm({ title: t('Delete “{name}”?', { name: category.name }), body: t('Events fall back to their automatic color.'), confirmLabel: t('Delete'), danger: true })) return
    try { await api.deleteCategory(category.id); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not delete category'), true) }
  }

  return (
    <Sheet title={category ? t('Edit category') : t('Add category')} onClose={onClose}
      actions={<>{category && <button className="btn btn-danger" onClick={del} aria-label={t('Delete')}><TrashIcon width={18} height={18} /></button>}<button className="btn btn-primary" onClick={save} disabled={!name.trim()}>{t('Save')}</button></>}>
      <div className="field"><label>{t('Name')}</label><input type="text" value={name} onChange={e => setName(e.target.value)} autoFocus={!category} /></div>
      <div className="field">
        <label>{t('Emoji')}</label>
        <div className="emoji-swatch-row">
          {CATEGORY_EMOJI.map(e => <button key={e} className={`emoji-swatch ${emoji === e ? 'active' : ''}`} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>{e}</button>)}
        </div>
        <AnyEmojiField value={emoji} onChange={setEmoji} />
      </div>
      <div className="field">
        <label>{t('Color')}</label>
        <div className="color-swatch-row">
          {MEMBER_PALETTE.map(c => <button key={c} className={`color-swatch ${color === c ? 'active' : ''}`} aria-pressed={color === c} style={{ background: c }} onClick={() => setColor(c)} aria-label={colorName(c)} />)}
          <CustomColorSwatch value={color} presets={MEMBER_PALETTE} onChange={hex => setColor(hex)} label={t('Custom category color')} />
        </div>
        <div className="settings-row-sub">{t('This color overrides the member color on the calendar.')}</div>
      </div>
      <div className="field">
        <label>{t('Keywords')}</label>
        <input type="text" value={keywordsText} onChange={e => setKeywordsText(e.target.value)} placeholder={t('e.g. birthday, bday, b-day')} />
        <div className="settings-row-sub">{t("Comma-separated. Matches whole words/phrases in an event's title, case-insensitive.")}</div>
      </div>
    </Sheet>
  )
}

function CalendarProvidersSection({ toast }: { toast: (m: string, persist?: boolean) => void }) {
  const [providers, setProviders] = useState<Providers | null>(null)
  const load = () => { api.getProviders().then(setProviders).catch(() => {}) }
  useEffect(load, [])
  if (!providers) return null
  return (
    <Section id="calendar-providers" title={t('Calendar providers')} icon={<LinkIcon width={16} height={16} />}>
      <PublicUrlRow providers={providers} toast={toast} onChanged={load} />
      <ProviderForm kind="google" providers={providers} toast={toast} onChanged={load} />
      <ProviderForm kind="microsoft" providers={providers} toast={toast} onChanged={load} />
    </Section>
  )
}

/** Settings → Calendars: where new events go unless someone picks another (default-calendar.ts on
 * the server). Automatic is the server's pick, the calendar marked `default` while nothing is set. */
function DefaultCalendarRow({ calendars, onSaved, toast }: { calendars: CalendarEntry[]; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const { settings, reloadCore } = useApp()
  const open = calendars.filter(c => c.writable && c.enabled && !c.needsReconnect)
  if (!open.length) return null
  const chosen = open.find(c => c.id === settings.defaultCalendarId)
  const auto = calendars.find(c => c.default)
  const kindLabel = (c: CalendarEntry) => c.kind === 'local' ? 'Kinwall' : PROVIDER_LABEL[c.kind] ?? c.kind
  const options = [
    { value: '', label: auto && !chosen ? t('Automatic: {name}', { name: auto.name }) : t('Automatic'), detail: t('Your own Kinwall calendar first') },
    ...open.map(c => ({ value: c.id, label: c.name, detail: kindLabel(c), lead: <PickSwatch color={c.color ?? '#888'} /> })),
  ]
  const save = async ([id]: string[]) => {
    try { await api.updateSettings({ defaultCalendarId: id || null }); reloadCore(); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  return (
    <div className="settings-row">
      <div>
        <div className="settings-row-label">{t('Default calendar for new events')}</div>
        <div className="settings-row-sub">{t('Where new events and shared invites go unless you pick another.')}</div>
      </div>
      <PickField label={t('Default calendar for new events')} title={t('Default calendar')} options={options} value={[chosen?.id ?? '']} onChange={save} />
    </div>
  )
}

/** Settings → Calendars: how long a new event lasts once its start is picked (eventEnd.ts). */
function EventLengthRow({ toast }: { toast: (m: string, persist?: boolean) => void }) {
  const { settings, reloadCore } = useApp()
  const label = (m: number) => m < 60 ? tn(m, '{n} minute', '{n} minutes') : tn(m / 60, '{n} hour', '{n} hours')
  const save = async (defaultEventMinutes: number) => {
    try { await api.updateSettings({ defaultEventMinutes }); reloadCore() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  return (
    <div className="settings-row">
      <div>
        <div className="settings-row-label">{t('New events last')}</div>
        <div className="settings-row-sub">{t('Picking a start fills in the end this long after it.')}</div>
      </div>
      <Choose hideLabel label={t('New events last')} value={settings.defaultEventMinutes ?? 60} onChange={next => void save(next)} sheet
        options={EVENT_LENGTHS.map(m => ({ value: m, label: label(m) }))} />
    </div>
  )
}

function CalendarsSection({ openAccountId, onOpenedAccount, toast }: { openAccountId: string | null; onOpenedAccount: () => void; toast: (m: string, persist?: boolean) => void }) {
  const dialog = useDialog()
  const { members } = useApp()
  const [calendars, setCalendars] = useState<CalendarEntry[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [localSheet, setLocalSheet] = useState(false)
  const [icsSheet, setIcsSheet] = useState(false)
  const [caldavSheet, setCaldavSheet] = useState(false)
  const [pickerAccountId, setPickerAccountId] = useState<string | null>(null)
  const [editCal, setEditCal] = useState<CalendarEntry | null>(null)
  const [oauth, setOauth] = useState({ google: false, microsoft: false })

  const load = () => {
    api.getCalendars().then(setCalendars).catch(() => {})
    api.getAccounts().then(setAccounts).catch(() => {})
    api.getProviders().then(p => setOauth({ google: p.google.configured, microsoft: p.microsoft.configured })).catch(() => {})
  }
  useEffect(load, [])
  useEffect(() => { if (openAccountId) { setPickerAccountId(openAccountId); onOpenedAccount() } }, [openAccountId, onOpenedAccount])

  const sync = async (id: string) => {
    try { await api.syncCalendar(id); load(); toast(t('Synced')) } catch (e) { toast(e instanceof ApiError ? e.message : t('Sync failed'), true) }
  }
  const reconnectIcs = async (c: CalendarEntry) => {
    const url = await dialog.prompt({
      title: t('Reconnect {name}', { name: c.name }), label: t('Feed URL for {name}', { name: c.name }), body: t('Its color, members and event tags are kept.'),
      type: 'url', placeholder: 'https://…', confirmLabel: t('Reconnect'),
      validate: v => (/^(https?|webcal):\/\/\S+$/i.test(v) ? null : t('Enter the full feed address, starting with https:// or webcal://')),
    })
    if (!url) return
    try { await api.updateCalendar(c.id, { url }); load(); toast(t('Reconnected, syncing…')) } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not reconnect'), true) }
  }
  const remove = async (id: string) => {
    if (!await dialog.confirm({ title: t('Remove this calendar and its events from Kinwall?'), body: t('Nothing is deleted from the original calendar.'), confirmLabel: t('Remove'), danger: true })) return
    try { await api.deleteCalendar(id); load() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not remove calendar'), true) }
  }

  return (
    <Section id="calendars" title={t('Calendars')} icon={<LinkIcon width={16} height={16} />}>
      <DefaultCalendarRow calendars={calendars} onSaved={load} toast={toast} />
      <EventLengthRow toast={toast} />
      {calendars.map(c => (
        <div key={c.id} className="cal-list-item">
          {/* The whole row opens Edit calendar: members, category, filter, hidden events. */}
          <button type="button" className="cal-list-top cal-edit-btn" onClick={() => setEditCal(c)}>
            <span className="cal-dot" style={{ background: c.color ?? '#888' }} />
            <span className="cal-name"><span className="sr-only">{t('Edit {name}', { name: c.name })}</span><span aria-hidden="true">{c.name}</span></span>
            <span className="cal-kind-badge">{c.kind}</span>
            <ChevronRight className="cal-edit-chevron" width={18} height={18} aria-hidden="true" />
            <span className={`cal-sub ${c.lastError ? 'error' : ''}`}>
              {c.lastError ? c.lastError : c.kind === 'local' ? t('Local calendar') : c.kind === 'village' ? t('Events other families share with this village group') : c.lastSyncedAt ? t('Synced {time}', { time: new Date(c.lastSyncedAt).toLocaleString(intlLocale()) }) : t('Never synced')}
            </span>
          </button>
          {c.needsReconnect && c.kind !== 'ics' && (
            <div className="settings-row-sub">{t('Reconnect via {provider}: connect the account below and add this calendar again. Its settings are kept.', { provider: PROVIDER_LABEL[c.kind] })}</div>
          )}
          {revoked(c) && [signInHint(accounts.find(a => a.id === c.accountId)?.name), familyLinkHint(c, members)].filter(Boolean).map(h => (
            <div key={h} className="settings-row-sub cal-hint">{h}</div>
          ))}
          <div className="cal-actions">
            {revoked(c) && <button className="btn btn-primary cal-reconnect" disabled={!oauth[c.kind]} onClick={() => connectCalendar(c.kind, m => toast(m, true))}>{t('Reconnect')}</button>}
            {c.needsReconnect && c.kind === 'ics' && <button className="link-btn" onClick={() => reconnectIcs(c)}>{t('Reconnect')}</button>}
            {c.kind !== 'local' && c.kind !== 'village' && !c.needsReconnect && <button className="link-btn" onClick={() => sync(c.id)}>{t('Sync now')}</button>}
            {c.kind !== 'village' && <button className="link-btn cal-remove" style={{ color: 'var(--danger)' }} onClick={() => remove(c.id)} aria-label={t('Remove {name}', { name: c.name })}>{t('Remove')}</button>}
          </div>
        </div>
      ))}
      <div className="connect-buttons" style={{ marginTop: 14 }}>
        <button className="connect-btn" onClick={() => setLocalSheet(true)}>+ {t('Local calendar')}</button>
        <button className="connect-btn" onClick={() => setIcsSheet(true)}>+ {t('ICS URL')}</button>
        <button className="connect-btn" onClick={() => setCaldavSheet(true)}>+ CalDAV</button>
        <button className="connect-btn" disabled={!oauth.google} onClick={() => connectCalendar('google', m => toast(m, true))}>{t('Connect {provider}', { provider: 'Google' })}{!oauth.google && <span className="connect-btn-note">{t('Needs setup')}</span>}</button>
        <button className="connect-btn" disabled={!oauth.microsoft} onClick={() => connectCalendar('microsoft', m => toast(m, true))}>{t('Connect {provider}', { provider: 'Outlook' })}{!oauth.microsoft && <span className="connect-btn-note">{t('Needs setup')}</span>}</button>
      </div>
      {(!oauth.google || !oauth.microsoft) && (
        <p className="settings-row-sub" style={{ marginTop: 8 }}>{t('Google and Outlook need a one-time app setup first, about 10 minutes, under Calendar providers below. Easier: + ICS URL subscribes to a link, and + CalDAV connects iCloud.')}</p>
      )}

      {localSheet && (
        <LocalCalendarSheet usedColors={calendars.map(c => c.color)} onClose={() => setLocalSheet(false)} onSaved={() => { setLocalSheet(false); load() }} toast={toast} />
      )}
      {icsSheet && (
        <IcsSheet usedColors={calendars.map(c => c.color)} onClose={() => setIcsSheet(false)} onSaved={() => { setIcsSheet(false); load() }} toast={toast} />
      )}
      {caldavSheet && (
        <CaldavSheet onClose={() => setCaldavSheet(false)}
          onAccountCreated={id => { setCaldavSheet(false); setPickerAccountId(id); load() }} toast={toast} />
      )}
      {pickerAccountId && (
        <RemoteCalendarPicker accountId={pickerAccountId} accountKind={accounts.find(a => a.id === pickerAccountId)?.kind ?? 'caldav'} accountName={accounts.find(a => a.id === pickerAccountId)?.name ?? t('Account')}
          calendars={calendars}
          onClose={() => setPickerAccountId(null)} onAdded={load} toast={toast} />
      )}
      {editCal && (
        <EditCalendarSheet calendar={editCal} onClose={() => setEditCal(null)}
          onSaved={() => { setEditCal(null); load() }}
          onSync={() => sync(editCal.id)}
          onRemove={() => { setEditCal(null); remove(editCal.id) }}
          toast={toast} />
      )}
    </Section>
  )
}

function EditCalendarSheet({ calendar, onClose, onSaved, onSync, onRemove, toast }: {
  calendar: CalendarEntry; onClose: () => void; onSaved: () => void; onSync: () => void; onRemove: () => void; toast: (m: string, persist?: boolean) => void
}) {
  const { members, categories } = useApp()
  const [name, setName] = useState(calendar.name)
  const [color, setColor] = useState(calendar.color ?? MEMBER_PALETTE[0])
  const [memberIds, setMemberIds] = useState(calendar.memberIds)
  const [categoryId, setCategoryId] = useState(calendar.categoryId)
  const [enabled, setEnabled] = useState(calendar.enabled)
  const [displayEdit, setDisplayEdit] = useState(calendar.displayEdit !== false)
  const [filter, setFilter] = useState(calendar.filter)
  const [filterOpen, setFilterOpen] = useState(false)
  const [hidden, setHidden] = useState<HiddenEvent[] | null>(null)
  const [hiddenOpen, setHiddenOpen] = useState(false)
  useEffect(() => { api.getHiddenEvents(calendar.id).then(setHidden).catch(() => setHidden([])) }, [calendar.id])

  const save = async () => {
    if (!name.trim()) return
    try {
      await api.updateCalendar(calendar.id, { name: name.trim(), color, memberIds, categoryId, enabled, displayEdit })
      onSaved()
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save calendar'), true) }
  }

  return (
    <Sheet title={t('Edit calendar')} onClose={onClose} actions={<button className="btn btn-primary btn-block" onClick={save}>{t('Save')}</button>}>
      <div className="field"><label>{t('Name')}</label><input type="text" value={name} onChange={e => setName(e.target.value)} /></div>
      <div className="field">
        <label>{t('Color')}</label>
        <div className="color-swatch-row">
          {MEMBER_PALETTE.map(c => <button key={c} className={`color-swatch ${color === c ? 'active' : ''}`} aria-pressed={color === c} style={{ background: c }} onClick={() => setColor(c)} aria-label={colorName(c)} />)}
          <CustomColorSwatch value={color} presets={MEMBER_PALETTE} onChange={hex => setColor(hex)} label={t('Custom calendar color')} />
        </div>
      </div>
      <MemberPicker members={members} selected={memberIds} onChange={setMemberIds} />
      <div className="field">
        <label>{t('Default category')}</label>
        <Choose hideLabel label={t('Default category')} value={categoryId ?? ''} onChange={next => setCategoryId(next || null)} sheet
          options={[
            { value: '', label: t('None') },
            ...categories.map(c => ({ value: c.id, label: `${c.emoji ? `${c.emoji} ` : ''}${c.name}` })),
          ]} />
        <div className="settings-row-sub">{t('Applied to events here with no keyword match or their own category.')}</div>
      </div>
      <div className="field">
        <label htmlFor="calendar-filter">{t('Filter')}</label>
        <button id="calendar-filter" type="button" className="sheet-link" aria-haspopup="dialog" aria-label={t('Filter: {summary}', { summary: filterSummary(filter) })} onClick={() => setFilterOpen(true)}>
          <span>{filterSummary(filter)}<small>{t('Which events the family sees')}</small></span><ChevronRight />
        </button>
      </div>
      {filterOpen && <CalendarFilterSheet calendar={{ ...calendar, filter }} onClose={() => setFilterOpen(false)} onSaved={f => { setFilter(f); setFilterOpen(false) }} />}
      <div className="field">
        <label htmlFor="calendar-hidden">{t('Hidden events')}</label>
        <button id="calendar-hidden" type="button" className="sheet-link" aria-haspopup="dialog" onClick={() => setHiddenOpen(true)}
          aria-label={t('Hidden events: {value}', { value: hidden === null ? t('loading') : hidden.length || tc('hidden', 'none') })}>
          <span>{hidden === null ? '…' : hidden.length ? t('{n} hidden', { n: hidden.length }) : t('None')}<small>{t('Hidden one by one, to show again')}</small></span><ChevronRight />
        </button>
      </div>
      {hiddenOpen && hidden && <HiddenEventsSheet calendar={calendar} hidden={hidden} onChanged={setHidden} onClose={() => setHiddenOpen(false)} />}
      <Switch checked={enabled} onChange={() => setEnabled(v => !v)} label={t('Enabled')} id="calendar-enabled-label" />
      {/* Read-only feeds (ICS links, read-only shared calendars): nobody edits their events, so no switch. */}
      {!calendar.writable ? <p className="settings-row-sub">{calendar.kind === 'ics' ? t("Read-only: this calendar's events come from a feed link and can't be added to or changed in Kinwall. You can still hide events or filter it.") : t("Read-only: this calendar's events come from its account and can't be added to or changed in Kinwall. You can still hide events or filter it.")}</p> : <Switch checked={displayEdit} onChange={() => setDisplayEdit(v => !v)} label={t("Wall screens and kids' devices can edit")} id="calendar-display-edit-label" hint={t("Off: only parents' devices add, change or delete its events. A kid's device can only ever change calendars that are for them.")} />}
      <div className="cal-actions" style={{ marginTop: 4 }}>
        {calendar.kind !== 'local' && calendar.kind !== 'village' && <button className="link-btn" onClick={onSync}>{t('Sync now')}</button>}
        {calendar.kind !== 'village' && <button className="link-btn" style={{ color: 'var(--danger)' }} onClick={onRemove}>{t('Remove')}</button>}
      </div>
      {/* For automations that name a calendar, like the meal kit blueprint's "Add dinners to calendar". */}
      <p className="settings-row-sub">{t('Calendar ID:')} <code style={{ userSelect: 'all', wordBreak: 'break-all' }}>{calendar.id}</code></p>
    </Sheet>
  )
}

function LocalCalendarSheet({ usedColors, onClose, onSaved, toast }: { usedColors: (string | null | undefined)[]; onClose: () => void; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const [name, setName] = useState('')
  const save = async () => {
    if (!name.trim()) return
    try { await api.createCalendar({ kind: 'local', name: name.trim(), color: nextPaletteColor(usedColors) }); onSaved() }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not add calendar'), true) }
  }
  return (
    <Sheet title={t('Add local calendar')} onClose={onClose} actions={<button className="btn btn-primary btn-block" onClick={save} disabled={!name.trim()}>{t('Add')}</button>}>
      <div className="field"><label>{t('Name')}</label><input type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t('e.g. Family')} autoFocus /></div>
    </Sheet>
  )
}

function IcsSheet({ usedColors, onClose, onSaved, toast }: { usedColors: (string | null | undefined)[]; onClose: () => void; onSaved: () => void; toast: (m: string, persist?: boolean) => void }) {
  const { members } = useApp()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [memberIds, setMemberIds] = useState<string[]>([])
  const save = async () => {
    if (!name.trim() || !url.trim()) return
    try { await api.createCalendar({ kind: 'ics', name: name.trim(), url: url.trim(), color: nextPaletteColor(usedColors), memberIds }); onSaved() }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not add calendar'), true) }
  }
  return (
    <Sheet title={t('Add ICS calendar')} onClose={onClose} actions={<button className="btn btn-primary btn-block" onClick={save} disabled={!name.trim() || !url.trim()}>{t('Add')}</button>}>
      <div className="field"><label>{t('Name')}</label><input type="text" value={name} onChange={e => setName(e.target.value)} autoFocus /></div>
      <div className="field"><label>{t('ICS URL')}</label><input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…" /></div>
      <MemberPicker members={members} selected={memberIds} onChange={setMemberIds} />
    </Sheet>
  )
}

function CaldavSheet({ onClose, onAccountCreated, toast }: { onClose: () => void; onAccountCreated: (id: string) => void; toast: (m: string, persist?: boolean) => void }) {
  const [name, setName] = useState('')
  const [serverUrl, setServerUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const save = async () => {
    if (!name.trim() || !serverUrl.trim() || !username.trim() || !password) return
    try {
      const acc = await api.createCaldavAccount({ name: name.trim(), serverUrl: serverUrl.trim(), username: username.trim(), password })
      onAccountCreated(acc.id)
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not connect CalDAV account'), true) }
  }
  return (
    <Sheet title={t('Connect {provider}', { provider: 'CalDAV' })} onClose={onClose} actions={<button className="btn btn-primary btn-block" onClick={save} disabled={!name.trim() || !serverUrl.trim() || !username.trim()}>{t('Connect')}</button>}>
      <div className="field"><label>{t('Account name')}</label><input type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t('e.g. iCloud')} autoFocus /></div>
      <div className="field"><label>{t('Server URL')}</label><input type="url" value={serverUrl} onChange={e => setServerUrl(e.target.value)} placeholder={ICLOUD_CALDAV} /></div>
      <div className="field"><label>{t('Username')}</label><input type="text" value={username} onChange={e => setUsername(e.target.value)} /></div>
      <div className="field"><label>{t('App password')}</label><input type="password" value={password} onChange={e => setPassword(e.target.value)} aria-describedby="caldav-hint" /></div>
      <CaldavHint />
    </Sheet>
  )
}

const ICLOUD_CALDAV = 'https://caldav.icloud.com'
/** What iCloud wants in the CalDAV form, which the field names alone don't say. */
export function CaldavHint() {
  return (
    <p className="settings-row-sub" id="caldav-hint">
      {t('For iCloud: server {server}, your Apple Account email as the username, and an {link} (not your Apple Account password).').split(/\{(\w+)\}/).map((part, i) => i % 2 === 0 ? part
        : part === 'server' ? <strong key={i}>{ICLOUD_CALDAV}</strong>
        : <a key={i} className="text-link" href="https://support.apple.com/102654" target="_blank" rel="noopener">{t('app-specific password')}</a>)}
    </p>
  )
}

const PROVIDER_LABEL: Record<string, string> = { google: 'Google', microsoft: 'Outlook', caldav: 'CalDAV' }

/** One row of an account's calendar picker (Settings and the setup wizard): a checkable row
 * with the calendar's color, name and badges. `added` rows are shown selected and locked. */
export function CalendarCheckRow({ name, color, checked, added, badge, readOnly, onChange }: {
  name: string; color: string; checked: boolean; added?: boolean; badge?: string; readOnly?: boolean; onChange: (v: boolean) => void
}) {
  return (
    <CheckRow checked={checked || !!added} onChange={next => onChange(next)} label={<span className="cal-choice"><span className="cal-dot" style={{ background: color }} aria-hidden="true" />
      <span className="cal-name">{name}</span>
      {added && <span className="cal-kind-badge">{t('Added')}</span>}
      {!added && badge && <span className="cal-kind-badge">{badge}</span>}
      {readOnly && <span className="cal-kind-badge">{t('read-only')}</span>}</span>} disabled={added} />
  )
}

/** What to tick when an account's calendars load: reconnect matches, or the only choice there is. */
export function initialPicks(selectable: string[], reconnect: string[] = []): Set<string> {
  return new Set(selectable.length === 1 ? selectable : reconnect.filter(id => selectable.includes(id)))
}

const plural = (n: number) => tn(n, '{n} calendar', '{n} calendars')

function RemoteCalendarPicker({ accountId, accountKind, accountName, calendars, onClose, onAdded, toast }: {
  accountId: string; accountKind: Account['kind']; accountName: string; calendars: CalendarEntry[]; onClose: () => void; onAdded: () => void; toast: (m: string, persist?: boolean) => void
}) {
  const { members } = useApp()
  const [remotes, setRemotes] = useState<RemoteCalendar[] | null>(null)
  const [added, setAdded] = useState<Set<string>>(new Set())
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [choice, setChoice] = useState<Record<string, { memberIds: string[]; color: string }>>({})
  const [progress, setProgress] = useState<string | null>(null)

  // An imported calendar with this remoteId: adding re-attaches it with its own settings.
  const placeholderFor = (rc: RemoteCalendar) => calendars.find(p => p.needsReconnect && p.kind === accountKind && p.remoteId === rc.remoteId)
  const isAdded = (rc: RemoteCalendar) => added.has(rc.remoteId) || calendars.some(c => !c.needsReconnect && c.accountId === accountId && c.remoteId === rc.remoteId)

  useEffect(() => {
    api.getRemoteCalendars(accountId).then(rs => {
      setRemotes(rs)
      const selectable = rs.filter(rc => !isAdded(rc)).map(rc => rc.remoteId)
      setChecked(initialPicks(selectable, rs.filter(placeholderFor).map(rc => rc.remoteId)))
    }).catch(() => { toast(t('Could not list remote calendars'), true); setRemotes([]) })
  }, [accountId, toast]) // eslint-disable-line react-hooks/exhaustive-deps -- picks are seeded once per account

  const todo = (remotes ?? []).filter(rc => checked.has(rc.remoteId) && !isAdded(rc))
  const addChecked = async () => {
    let done = 0
    for (const rc of todo) {
      setProgress(t('Adding {n} of {total}…', { n: done + 1, total: todo.length }))
      const c = choice[rc.remoteId] ?? { memberIds: [], color: rc.color ?? MEMBER_PALETTE[0] }
      try {
        await api.createCalendar({ kind: accountKind, accountId, remoteId: rc.remoteId, name: rc.name, color: c.color, memberIds: c.memberIds, writable: rc.writable })
        done++
        setAdded(s => new Set(s).add(rc.remoteId))
      } catch (e) {
        // Stop here and keep the sheet open: what was added shows as Added, the rest stay ticked.
        const err = e instanceof ApiError ? e.message : t('Could not add calendar')
        const msg = done ? t('Added {calendars}, then: {error}', { calendars: plural(done), error: err }) : err
        toast(msg, true); announce(msg, true); setProgress(null); onAdded()
        return
      }
    }
    setProgress(null)
    onAdded()
    toast(t('Added {calendars}', { calendars: plural(done) })); announce(t('Added {calendars}', { calendars: plural(done) }))
    onClose()
  }

  const busy = progress !== null
  return (
    <Sheet title={t('Calendars for {name}', { name: accountName })} onClose={onClose} onCancel={onClose} dismissable={false}
      actions={<>
        <button className="btn btn-secondary" onClick={onClose} disabled={busy}>{t('Cancel')}</button>
        <button className="btn btn-primary" style={{ flex: 1 }} onClick={addChecked} disabled={busy || todo.length === 0}>
          {progress ?? t('Add {calendars}', { calendars: plural(todo.length) })}
        </button>
      </>}>
      <p className="settings-row-sub" style={{ marginTop: 0 }}>{t('Pick the calendars to show on the wall. You can change this any time under Calendars.')}</p>
      {busy && <span className="sr-only" role="status">{progress}</span>}
      {remotes === null ? <div className="state-card">{t('Loading…')}</div> : remotes.length === 0 ? (
        <div className="empty-card">{t('No remote calendars found.')}</div>
      ) : remotes.map(rc => {
        const c = choice[rc.remoteId] ?? { memberIds: [], color: rc.color ?? MEMBER_PALETTE[0] }
        const existing = placeholderFor(rc)
        const done = isAdded(rc)
        const on = checked.has(rc.remoteId)
        return (
          <div key={rc.remoteId} className="cal-list-item">
            <CalendarCheckRow name={existing?.name ?? rc.name} color={existing?.color ?? c.color} checked={on} added={done}
              badge={existing ? t('will reconnect') : undefined} readOnly={!rc.writable}
              onChange={v => setChecked(s => { const n = new Set(s); if (v) n.add(rc.remoteId); else n.delete(rc.remoteId); return n })} />
            {on && !done && !existing && <MemberPicker members={members} selected={c.memberIds} onChange={ids => setChoice(s => ({ ...s, [rc.remoteId]: { ...c, memberIds: ids } }))} />}
          </div>
        )
      })}
    </Sheet>
  )
}

/** What kind of authenticator a passkey lives on, from the transports it reported at
 * registration. iCloud Keychain / Google Password Manager passkeys report ['internal', 'hybrid']
 * (they can also be used from a nearby phone), so 'hybrid' only counts without 'internal'. */
function passkeyKind(transports: string[] = []): string | null {
  if (transports.includes('usb') || transports.includes('nfc') || transports.includes('ble')) return t('Security key')
  if (transports.includes('hybrid') && !transports.includes('internal')) return t('Phone / other device')
  return null
}

function PasskeysSection({ me, toast, onChanged }: { me: Me; toast: (m: string, persist?: boolean) => void; onChanged: () => void }) {
  const dialog = useDialog()
  const [passkeys, setPasskeys] = useState<Passkey[]>([])
  // false = closed; 'default' = this device (browser's choice, usually Face ID / Touch ID);
  // 'cross-platform' = a hardware security key or a phone via QR.
  const [creating, setCreating] = useState<false | 'default' | 'cross-platform'>(false)
  const [name, setName] = useState(() => t('This device'))
  const [qr, setQr] = useState<{ token: string; expiresAt: string } | null>(null)
  const [renaming, setRenaming] = useState<Passkey | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const load = () => { api.getPasskeys().then(setPasskeys).catch(() => {}) }
  useEffect(load, [])

  const create = async () => {
    if (!name.trim()) return
    try {
      // bearer flow: this device already has an admin key/session, so the returned session is ignored
      await registerPasskey(name.trim(), undefined, undefined, creating === 'cross-platform' ? 'cross-platform' : undefined)
      setCreating(false); setName(t('This device'))
      load(); onChanged()
    } catch (e) { toast(e instanceof Error ? e.message : t('Could not create passkey'), true) }
  }
  const startAnotherDevice = async () => {
    try { setQr(await api.passkeyRegisterToken()) }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not start pairing'), true) }
  }
  const rename = async () => {
    if (!renaming || !renameValue.trim()) return
    try { await api.renamePasskey(renaming.id, renameValue.trim()); setRenaming(null); load() }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not rename passkey'), true) }
  }
  const remove = async (p: Passkey) => {
    const body = passkeys.length === 1 ? t("This is your last passkey — you'll need an admin key to sign in until you add another.") : undefined
    if (!await dialog.confirm({ title: t('Remove "{name}"?', { name: p.name }), body, confirmLabel: t('Remove'), danger: true })) return
    try { await api.deletePasskey(p.id); load(); onChanged() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not remove passkey'), true) }
  }
  const signOut = async () => {
    try { await api.sessionLogout() } catch { /* ignore - clearing locally either way */ }
    await clearKey()
    location.reload()
  }

  if (!passkeysSupported()) {
    return (
      <Section id="passkeys" title={t('Passkeys')} icon={<KeyIcon width={16} height={16} />}>
        <p className="settings-row-sub">{t('Passkeys need https or localhost — using an admin key instead. To add one, open Kinwall at an https address (in Home Assistant, open Home Assistant over https).')}</p>
      </Section>
    )
  }

  return (
    <Section id="passkeys" title={t('Parent devices')} icon={<KeyIcon width={16} height={16} />} keywords={[t('Passkeys')]}>
      <p className="settings-row-sub">{t('Phones and computers that sign in with a passkey. Parents can change everything.')}</p>
      {inFrame() && <p className="settings-row-sub">{t("Inside Home Assistant's panel, some browsers won't add a passkey.")} <a className="text-link" href={location.href} target="_blank" rel="noopener">{t('Open Kinwall in its own tab')}</a>{t(' to add one.')}</p>}
      {me.kind === 'session' && (
        <div className="settings-row">
          <div className="settings-row-label">{me.keyName === 'Recovery code' ? t('Signed in with a recovery code') : t('Signed in with a passkey')}</div>
          <button className="link-btn" style={{ color: 'var(--danger)' }} onClick={signOut}>{t('Sign out')}</button>
        </div>
      )}
      {passkeys.map(p => (
        <div key={p.id} className="key-item">
          {renaming?.id === p.id ? (
            <div className="inline-form" style={{ flex: 1 }}>
              <input type="text" value={renameValue} onChange={e => setRenameValue(e.target.value)} autoFocus aria-label={t('Passkey name')} />
              <button className="btn btn-primary" onClick={rename}>{t('Save')}</button>
              <button className="link-btn" onClick={() => setRenaming(null)}>{t('Cancel')}</button>
            </div>
          ) : (
            <button type="button" className="plain-btn" style={{ flex: 1 }} onClick={() => { setRenaming(p); setRenameValue(p.name) }} aria-label={t('Rename passkey {name}', { name: p.name })}>
              <div className="settings-row-label">{p.name}</div>
              <div className="settings-row-sub">
                {t('created {date}', { date: shortDate(new Date(p.createdAt)) })}
                {p.lastUsedAt ? ` · ${t('used {date}', { date: shortDate(new Date(p.lastUsedAt)) })}` : ` · ${t('never used')}`}
                {passkeyKind(p.transports) && ` · ${passkeyKind(p.transports)}`}
              </div>
            </button>
          )}
          <button className="icon-btn" onClick={() => remove(p)} aria-label={t('Remove passkey {name}', { name: p.name })}><TrashIcon width={16} height={16} /></button>
        </div>
      ))}
      {creating ? (
        <div className="field" style={{ margin: '10px 0 0' }}>
          <label>{t('Passkey name')}</label>
          <div className="inline-form" style={{ marginTop: 0 }}>
            <input type="text" value={name} onChange={e => setName(e.target.value)} autoComplete="off" autoFocus />
            <button className="btn btn-primary" onClick={create} disabled={!name.trim()}>{t('Create')}</button>
            <button className="link-btn" onClick={() => setCreating(false)}>{t('Cancel')}</button>
          </div>
        </div>
      ) : (
        <>
          <button className="add-row-btn" onClick={() => { setName(t('This device')); setCreating('default') }}><PlusIcon width={20} height={20} />{t('Add a passkey on this phone or computer')}</button>
          <button className="link-btn" style={{ minHeight: 44 }} onClick={() => { setName(t('Security key')); setCreating('cross-platform') }}>{t('Use a security key or another device')}</button>
        </>
      )}
      {qr ? (
        <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <QrCode value={new URL(`#/admin-setup?token=${qr.token}`, document.baseURI).href} size={168} />
          <div className="settings-row-sub">{t("Scan with the other parent's phone or computer to make it a parent device.")}</div>
          <button className="link-btn" onClick={() => setQr(null)}>{t('Done')}</button>
        </div>
      ) : (
        <button className="add-row-btn" onClick={startAnotherDevice}><PlusIcon width={20} height={20} />{t("Add another parent's phone or computer")}</button>
      )}
    </Section>
  )
}

const NUDGE_DISMISSED_KEY = 'kinwall.secondWayInDismissedAt'
const NUDGE_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000

/** Top of Access: shown while there's only one way in (≤1 passkey and no unused recovery codes).
 * Dismissing snoozes it on this device for 30 days. */
function SecondWayInNudge({ tick }: { tick: number }) {
  const [show, setShow] = useState(false)
  useEffect(() => {
    try { if (Date.now() - Number(localStorage.getItem(NUDGE_DISMISSED_KEY) ?? 0) < NUDGE_SNOOZE_MS) return } catch { /* storage blocked */ }
    Promise.all([api.getPasskeys(), api.getRecoveryCodes()])
      .then(([passkeys, codes]) => setShow(passkeys.length <= 1 && codes.remaining === 0))
      .catch(() => {})
  }, [tick])
  if (!show) return null
  // Moves focus too, so keyboard and screen-reader users land where the page scrolled to.
  const jump = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })
    document.getElementById(`${id}-title`)?.focus({ preventScroll: true })
  }
  const dismiss = () => {
    try { localStorage.setItem(NUDGE_DISMISSED_KEY, String(Date.now())) } catch { /* storage blocked */ }
    setShow(false)
  }
  return (
    <div className="new-key-banner">
      <div className="settings-row-label">{t("Add a second way in, like another parent's phone or recovery codes, so losing one device doesn't lock the family out.")}</div>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <button className="link-btn" onClick={() => jump('passkeys')}>{t('Parent devices')}</button>
        <button className="link-btn" onClick={() => jump('recovery-codes')}>{t('Recovery codes')}</button>
        <button className="link-btn" style={{ marginLeft: 'auto' }} onClick={dismiss}>{t('Not now')}</button>
      </div>
    </div>
  )
}

/** A freshly generated set, shown once (setup wizard and Settings → Access): grid, copy, .txt. */
export function RecoveryCodesView({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false)
  const text = `${t('Kinwall recovery codes for {host}', { host: location.host })}\n${t('Each code signs in once. Generated {date}.', { date: new Date().toLocaleDateString(intlLocale()) })}\n\n${codes.join('\n')}\n`
  const copy = () => { navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => {}) }
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'kinwall-recovery-codes.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <div className="new-key-banner">
      <ul className="recovery-grid">{codes.map(c => <li key={c}>{c}</li>)}</ul>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-secondary" style={{ flex: 1 }} onClick={copy}>{copied ? t('Copied') : t('Copy all')}</button>
        <button className="btn btn-secondary" style={{ flex: 1 }} onClick={download}>{t('Download .txt')}</button>
      </div>
    </div>
  )
}

function RecoveryCodesSection({ toast, onChanged }: { toast: (m: string, persist?: boolean) => void; onChanged: () => void }) {
  const dialog = useDialog()
  const [status, setStatus] = useState<{ total: number; remaining: number; createdAt: string | null } | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => { api.getRecoveryCodes().then(setStatus).catch(() => {}) }
  useEffect(load, [])
  const generate = async () => {
    if (status?.total && !await dialog.confirm({ title: t('Generate new recovery codes?'), body: t('The old ones stop working immediately.'), confirmLabel: t('Generate new codes'), danger: true })) return
    setBusy(true)
    try { setCodes((await api.generateRecoveryCodes()).codes); load(); onChanged() }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not generate recovery codes'), true) }
    finally { setBusy(false) }
  }
  return (
    <Section id="recovery-codes" title={t('Recovery codes')} icon={<LockIcon width={16} height={16} />}>
      <p className="settings-row-sub">{t('One-time codes that sign you in if every passkey device is lost. Keep them somewhere safe, like a password manager or printed with your important papers.')}</p>
      {codes ? <>
        <p className="settings-row-sub">{t("Save these now — they won't be shown again.")}</p>
        <RecoveryCodesView codes={codes} />
        <button className="link-btn" onClick={() => setCodes(null)}>{t('Done')}</button>
      </> : <>
        {status && (
          <div className="settings-row">
            <div>
              <div className="settings-row-label">{status.total ? t('{n} of {total} left', { n: status.remaining, total: status.total }) : t('No recovery codes yet')}</div>
              {status.createdAt && <div className="settings-row-sub">{t('created {date}', { date: shortDate(new Date(status.createdAt)) })}</div>}
            </div>
          </div>
        )}
        <button className="add-row-btn" onClick={generate} disabled={busy}><PlusIcon width={20} height={20} />{status?.total ? t('Generate new codes') : t('Generate recovery codes')}</button>
      </>}
    </Section>
  )
}

// Admin keys only — display keys are created exclusively through pairing (see DisplaysSection),
// so there's one place to mint each kind of key instead of two overlapping ones. Revoking a
// display key still works here-or-there since both call the same DELETE /api/keys/:id, but this
// list only shows admin keys to keep that one job in Displays.
/** OAuth connections (e.g. an MCP client) - approved on the consent screen, revoked here.
 * Kinwall's own app also has an owner ("Whose device is this?"), changeable here. */
/** The Kinwall app's widgets and Watch keys under `parent` (the device or app sign-in that made them,
 * wallScreen.ts widgetParent), or, with `parent` null, the ones Kinwall can't place. */
const widgetsUnder = (all: ApiKey[], parent: { keyId: string } | { grantId: string } | null) =>
  all.filter(k => k.kind === 'widgets' && JSON.stringify(widgetParent(k, all)) === JSON.stringify(parent))

/** A line under a phone for its widgets and Watch, each removable (say the phone was lost). They go
 * with the phone anyway: removing or disconnecting it signs them out too. */
function WidgetKeys({ keys, onChanged, toast }: { keys: ApiKey[]; onChanged: () => void; toast: (m: string, persist?: boolean) => void }) {
  const dialog = useDialog()
  if (keys.length === 0) return null
  const remove = async (k: ApiKey) => {
    if (!await dialog.confirm({ title: t('Remove "{name}"?', { name: k.name }), body: t('They stop updating until the phone signs in again.'), confirmLabel: t('Remove'), danger: true })) return
    try { await api.deleteKey(k.id); onChanged() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not remove it'), true) }
  }
  return (
    <div className="widget-keys" role="group" aria-label={t('Widgets and Watch')}>
      {keys.map(k => (
        <div key={k.id} className="widget-key">
          <div className="key-item-info">
            <div className="settings-row-label">{/watch/i.test(k.name) ? '⌚' : '🧩'} {k.name}</div>
            <div className="settings-row-sub">{k.lastUsedAt ? t('used {date}', { date: shortDate(new Date(k.lastUsedAt)) }) : t('never used')}</div>
          </div>
          <button className="icon-btn" onClick={() => remove(k)} aria-label={t('Remove {name}', { name: k.name })}><TrashIcon width={16} height={16} /></button>
        </div>
      ))}
    </div>
  )
}

function ConnectedAppsSection({ toast }: { toast: (m: string, persist?: boolean) => void }) {
  const dialog = useDialog()
  const { reloadCore, members, settings, healthDevice } = useApp()
  const setHealth = async (on: boolean) => {
    try { await api.updateSettings({ aiHealthAccess: on }); reloadCore() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  const setTripDetails = async (appTripDetails: Settings['appTripDetails']) => {
    try { await api.updateSettings({ appTripDetails }); reloadCore() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true) }
  }
  const tripDetailsHint = settings.appTripDetails === 'read'
    ? t('Apps with full access can save and read booking details, except door codes and arrival notes. Whatever an app reads goes to the company behind that app.')
    : settings.appTripDetails === 'write'
      ? t('Apps with full access can save booking details, such as a confirmation number from an email. They see only which details are filled in, never what they say.')
      : t("Off: connected apps can't see or save booking details, such as confirmation numbers and door codes.")
  const ownerName = (o: string | null) => { const m = o && o !== 'shared' ? members.find(x => x.id === o) : undefined; return m ? `${m.avatar} ${t("{name}'s device", { name: m.name })}` : t('Anyone can use it') }
  const [apps, setApps] = useState<Awaited<ReturnType<typeof api.getAuthorizations>>>([])
  const [keys, setKeys] = useState<ApiKey[]>([])
  const load = () => { api.getAuthorizations().then(setApps).catch(() => {}); api.getKeys().then(setKeys).catch(() => {}) }
  useEffect(load, [])
  const revoke = async (id: string, name: string) => {
    const widgets = widgetsUnder(keys, { grantId: id }).length > 0
    if (!await dialog.confirm({ title: t('Disconnect {name}?', { name }), body: widgets ? t('It will need to be approved again to use Kinwall. Its widgets and Watch are signed out too.') : t('It will need to be approved again to use Kinwall.'), confirmLabel: t('Disconnect'), danger: true })) return
    try { await api.revokeAuthorization(id); load() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not disconnect'), true) }
  }
  const changeOwner = async (id: string, owner: string) => {
    try { await api.setAuthorizationOwner(id, owner); load(); reloadCore() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not change whose device it is'), true) }
  }
  return (
    <Section id="connected-apps" title={t('Connected apps')} icon={<LinkIcon width={16} height={16} />}>
      <p className="settings-row-sub">{t("Other apps you've let into your family's Kinwall, such as an assistant or the Kinwall phone app. Each one asked first, and Disconnect takes its access away.")}</p>
      {apps.length === 0 && <p className="settings-row-sub">{t('Apps you connect with sign-in (like an MCP-compatible client) appear here. Point them at {url}.', { url: `${location.origin}/mcp` })}</p>}
      {apps.map(a => (
        <Fragment key={a.id}>
          <div className={a.deviceApp && !a.current ? 'key-item key-item-owned' : 'key-item'}>
            <div className="key-item-info">
              <div className="settings-row-label">{a.clientName}{a.current && <> <span className="cal-kind-badge">{t('This device')}</span></>}</div>
              <div className="settings-row-sub">
                {a.scope === 'admin' ? t('Full access') : t('Everyday access')}
                {a.current && ` · ${ownerName(a.owner)}`}
                {' · '}{t('connected {date}', { date: shortDate(new Date(a.createdAt)) })}
                {a.lastUsedAt ? ` · ${t('used {date}', { date: shortDate(new Date(a.lastUsedAt)) })}` : ''}
              </div>
            </div>
            {/* Everyday access is a kid's or shared, never a grown-up's (it would open their journal). */}
            {a.deviceApp && !a.current && <OwnerSelect value={a.owner ?? 'shared'} onChange={v => changeOwner(a.id, v)} label={t('Whose device {name} is', { name: a.clientName })} />}
            {!a.current && <button className="icon-btn" onClick={() => revoke(a.id, a.clientName)} aria-label={t('Disconnect {name}', { name: a.clientName })}><TrashIcon width={16} height={16} /></button>}
          </div>
          <WidgetKeys keys={widgetsUnder(keys, { grantId: a.id })} onChanged={load} toast={toast} />
        </Fragment>
      ))}
      {healthDevice && <Switch checked={settings.aiHealthAccess} onChange={() => setHealth(!settings.aiHealthAccess)} label={t('Let connected apps see health entries')} id="ai-health-label" hint={t("Off: connected apps can't read or change the Health tracker.")} />}
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <div className="settings-row-label" id="app-trip-details-label">{t('Let connected apps manage trip booking details')}</div>
        <Segmented aria-labelledby="app-trip-details-label" aria-describedby="app-trip-details-hint" label={t('Let connected apps manage trip booking details')} value={settings.appTripDetails ?? 'off'} onChange={setTripDetails}
          options={[{ key: 'off', label: t('Off') }, { key: 'write', label: t('Add and update') }, { key: 'read', label: t('Read and update') }]} />
        <div className="settings-row-sub" id="app-trip-details-hint">{tripDetailsHint}</div>
      </div>
    </Section>
  )
}

/** Whose device this parent's device is (PUT /api/me/owner): a grown-up, so it reads their private
 * journal. The admin key, a recovery sign-in and connected apps can't belong to anyone (the server says so). */
function ThisDeviceOwnerSection({ me, toast }: { me: Me; toast: (m: string, persist?: boolean) => void }) {
  const { members, meMemberId, reloadCore } = useApp()
  const grownUps = members.filter(m => m.grownUp && !m.helper) // never a helper's (family.ts)
  if (me.scope !== 'admin' || grownUps.length === 0) return null
  const change = async (owner: string) => {
    try { await api.setMyOwner(owner); reloadCore(); toast(t('Saved')) } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't change that"), true) }
  }
  return (
    <Section id="this-device" title={t('This device')}>
      <div className="settings-row">
        <div>
          <div className="settings-row-label" id="this-device-owner">{t('Whose device is this?')}</div>
          <div className="settings-row-sub">{t("It opens that person's private journal. Their own devices get a note when this changes, and it's in Access → Security activity.")}</div>
        </div>
        <Choose hideLabel label={t('Whose device is this?')} aria-labelledby="this-device-owner" value={meMemberId ?? 'shared'} onChange={next => change(next)} sheet
          options={[
            { value: 'shared', label: t('Shared (whole family)') },
            ...grownUps.map(m => ({ value: m.id, label: `${m.avatar} ${m.name}` })),
          ]} />
      </div>
    </Section>
  )
}

function KeysSection({ toast }: { toast: (m: string, persist?: boolean) => void }) {
  const dialog = useDialog()
  const { members, reloadCore } = useApp()
  const [all, setAll] = useState<ApiKey[]>([])
  const keys = all.filter(k => k.scope === 'admin')
  const [newKey, setNewKey] = useState<{ name: string; key: string } | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [renamingKey, setRenamingKey] = useState<ApiKey | null>(null)
  const [renameKeyValue, setRenameKeyValue] = useState('')
  const load = () => { api.getKeys().then(setAll).catch(() => {}) }
  useEffect(load, [])

  const create = async () => {
    if (!name.trim()) return
    try {
      const k = await api.createKey(name.trim(), 'admin')
      setNewKey({ name: k.name, key: k.key })
      setCreating(false); setName('')
      load()
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not create key'), true) }
  }
  const renameKey = async () => {
    if (!renamingKey || !renameKeyValue.trim()) return
    try {
      await api.renameKey(renamingKey.id, renameKeyValue.trim())
      setRenamingKey(null)
      load()
      reloadCore()
      toast(t('Key renamed'))
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not rename key'), true)
    }
  }
  const del = async (id: string) => { if (!await dialog.confirm({ title: t('Delete this API key?'), body: widgetsUnder(all, { keyId: id }).length ? t('Anything using it stops working immediately. So do the widgets and Watch it made.') : t('Anything using it stops working immediately.'), confirmLabel: t('Delete'), danger: true })) return; try { await api.deleteKey(id); load() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not delete key'), true) } }
  const copy = async (key: string) => { try { await navigator.clipboard.writeText(key); toast(t('Key copied')) } catch { toast(t('Could not copy — select and copy manually'), true) } }

  return (
    <Section id="api-keys" title={t('API Keys')} icon={<KeyIcon width={16} height={16} />}>
      <p className="settings-row-sub">{t('Passwords for your own scripts and home automations to use Kinwall. Each one can do what a parent can, so keep it secret.')}</p>
      {newKey && (
        <div className="new-key-banner">
          <div style={{ fontWeight: 800 }}>{t("{name} — save this now, it won't be shown again", { name: newKey.name })}</div>
          <div className="new-key-value">{newKey.key}</div>
          <button className="btn btn-secondary" onClick={() => copy(newKey.key)}>{t('Copy key')}</button>
        </div>
      )}
      {keys.map(k => (
        <Fragment key={k.id}>
          {renamingKey?.id === k.id ? (
            <div className="key-item">
              <div className="inline-form" style={{ flex: 1 }}>
                <input type="text" value={renameKeyValue} onChange={e => setRenameKeyValue(e.target.value)} autoFocus aria-label={t('Key name')} onKeyDown={e => { if (e.key === 'Enter') renameKey(); else if (e.key === 'Escape') setRenamingKey(null) }} />
                <button className="btn btn-primary" onClick={renameKey} disabled={!renameKeyValue.trim()}>{t('Save')}</button>
                <button className="link-btn" onClick={() => setRenamingKey(null)}>{t('Cancel')}</button>
              </div>
            </div>
          ) : (
            <div className="key-item key-item-owned">
              <button type="button" className="plain-btn key-item-info" onClick={() => { setRenamingKey(k); setRenameKeyValue(k.name) }} aria-label={t('Rename key {name}', { name: k.name })}>
                <div className="settings-row-label">{k.name} <span className="cal-kind-badge">{k.scope}</span></div>
                <div className="settings-row-sub">{[k.prefix && `${k.prefix}…`, k.lastUsedAt ? t('used {date}', { date: shortDate(new Date(k.lastUsedAt)) }) : t('never used')].filter(Boolean).join(' · ')}</div>
              </button>
              {/* A full-access key can belong to a grown-up: then it reads their private journal. */}
              <OwnerSelect value={k.owner ?? 'shared'} members={members.filter(m => m.grownUp && !m.helper)} onChange={v => api.setKeyOwner(k.id, v).then(() => { load(); reloadCore() }, e => toast(e instanceof ApiError ? e.message : t('Could not change who it belongs to'), true))} label={t('Who {name} belongs to', { name: k.name })} />
              <button className="icon-btn" onClick={() => del(k.id)} aria-label={t('Delete {name}', { name: k.name })}><TrashIcon width={16} height={16} /></button>
            </div>
          )}
          <WidgetKeys keys={widgetsUnder(all, { keyId: k.id })} onChanged={load} toast={toast} />
        </Fragment>
      ))}
      {creating ? (
        <div className="field" style={{ margin: '10px 0 0' }}>
          <label>{t('Key name')}</label>
          <div className="inline-form" style={{ marginTop: 0 }}>
            <input type="text" value={name} onChange={e => setName(e.target.value)} autoComplete="off" autoFocus />
            <button className="btn btn-primary" onClick={create} disabled={!name.trim()}>{t('Create')}</button>
            <button className="link-btn" onClick={() => setCreating(false)}>{t('Cancel')}</button>
          </div>
        </div>
      ) : (
        <button className="add-row-btn" onClick={() => setCreating(true)}><PlusIcon width={20} height={20} />{t('New admin key')}</button>
      )}
    </Section>
  )
}

// Display keys are minted only via pairing (device-flow: a display shows a code, this form
// approves it) rather than a raw "create key" button — see the API Keys section comment above
// for why. Listing + Revoke reuse the same GET/DELETE /api/keys the API Keys section uses.
/** Who a full-access device (a parent's key, the Kinwall app's sign-in) belongs to: the whole family, or one grown-up. */
export function OwnerSelect({ value, onChange, members, id, label }: { value: string; onChange: (v: string) => void; members?: Member[]; id?: string; label?: string }) {
  const ctx = useContext(AppContext)
  const list = (members ?? ctx?.members ?? []).filter(m => m.kind !== 'pet')
  return (
    <Choose hideLabel label={label ?? t('Whose device is this?')} id={id} value={value} onChange={next => onChange(next)} sheet
      options={[
        { value: 'shared', label: t('Anyone (whole family)') },
        ...list.map(m => ({ value: m.id, label: `${m.avatar} ${m.name}` })),
      ]} />
  )
}

// Shared screens, and devices that are one person's (a kid's or a grown-up's: the picker on each says whose).
const KIND_GROUPS: { id: string; kinds: (DeviceKind | null)[]; title: string }[] = [
  { id: 'shared', kinds: ['wall'], title: msg('Shared screens') },
  { id: 'personal', kinds: ['kid', 'grownup'], title: msg('Personal devices') },
  { id: 'none', kinds: [null], title: msg('Not set yet') },
]

function DisplaysSection({ toast }: { toast: (m: string, persist?: boolean) => void }) {
  const dialog = useDialog()
  const { reloadCore, members } = useApp()
  const [all, setAll] = useState<ApiKey[]>([])
  // The app's widgets and Watch show under the device that made them, not as paired devices.
  const keys = all.filter((k): k is ApiKey & { kind?: DeviceKind | null } => k.scope === 'display' && k.kind !== 'widgets')
  const unplaced = widgetsUnder(all, null)
  const [code, setCode] = useState('')
  const [name, setName] = useState(() => t('Wall screen'))
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<ApiKey | null>(null)
  const [renameValue, setRenameValue] = useState('')
  // The Board's "Put Kinwall on the wall" links to section=paired-devices, which opens the sheet.
  const [adding, setAdding] = useState(() => new URLSearchParams(location.hash.split('?')[1] || '').get('section') === 'paired-devices')
  const load = () => { api.getKeys().then(setAll).catch(() => {}) }
  useEffect(load, [])

  const [what, setWhat] = useState('wall')
  const pickedMember = members.find(m => m.id === parseDeviceKind(what).owner)
  const pair = async () => {
    if (code.length !== 6 || !name.trim()) return
    setBusy(true)
    try {
      await api.pairApprove(code, name.trim(), parseDeviceKind(what))
      setCode('')
      setAdding(false)
      toast(t('Device added'))
      load()
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Couldn't add the device"), true)
    } finally {
      setBusy(false)
    }
  }
  const rename = async () => {
    if (!renaming || !renameValue.trim()) return
    try {
      await api.renameKey(renaming.id, renameValue.trim())
      setRenaming(null)
      load()
      reloadCore()
      toast(t('Device renamed'))
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not rename device'), true)
    }
  }
  const changeKind = async (k: ApiKey, next: string) => {
    try { await api.setKeyKind(k.id, parseDeviceKind(next)); load(); reloadCore(); toast(deviceKindSaid(k.name, next, members)) } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not change what it is'), true) }
  }
  const revoke = async (k: ApiKey) => {
    if (!await dialog.confirm({ title: t('Remove "{name}"?', { name: k.name }), body: widgetsUnder(all, { keyId: k.id }).length ? t('It will be signed out and need pairing again. So will its widgets and Watch.') : t('It will be signed out and need pairing again.'), confirmLabel: t('Remove'), danger: true })) return
    try { await api.deleteKey(k.id); load() } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't remove the device"), true) }
  }

  return (
    <Section id="paired-devices" title={t('Paired devices')} icon={<MonitorIcon width={16} height={16} />}>
      <p className="settings-row-sub">{t('Paired with a code. They get the calendar, chores and lists, but not settings. Anyone who manages Kinwall signs in with a passkey instead.')}</p>
      {keys.length === 0 && <p className="settings-row-sub">{t('None yet. Open Kinwall on the device and choose "Set up with a code" to get a code.')}</p>}
      {KIND_GROUPS.map(g => ({ ...g, keys: keys.filter(k => g.kinds.includes(deviceKindOf(k, members))) })).filter(g => g.keys.length > 0).map(g => (
        <div key={g.id} role="group" aria-labelledby={`device-kind-${g.id}`}>
          <div className="settings-row-label device-kind-title" id={`device-kind-${g.id}`}>{tm(g.title)}</div>
          {g.keys.map(k => (
            <Fragment key={k.id}>
              {renaming?.id === k.id ? (
                <div className="key-item">
                  <div className="inline-form" style={{ flex: 1 }}>
                    <input type="text" value={renameValue} onChange={e => setRenameValue(e.target.value)} autoFocus aria-label={t('Device name')} onKeyDown={e => { if (e.key === 'Enter') rename(); else if (e.key === 'Escape') setRenaming(null) }} />
                    <button className="btn btn-primary" onClick={rename} disabled={!renameValue.trim()}>{t('Save')}</button>
                    <button className="link-btn" onClick={() => setRenaming(null)}>{t('Cancel')}</button>
                  </div>
                </div>
              ) : (
                <div className="key-item key-item-owned">
                  <button type="button" className="plain-btn key-item-info" onClick={() => { setRenaming(k); setRenameValue(k.name) }} aria-label={t('Rename device {name}', { name: k.name })}>
                    <div className="settings-row-label">{k.name}</div>
                    <div className="settings-row-sub">
                      {t('created {date}', { date: shortDate(new Date(k.createdAt)) })}
                      {k.lastUsedAt ? ` · ${t('used {date}', { date: shortDate(new Date(k.lastUsedAt)) })}` : ` · ${t('never used')}`}
                    </div>
                  </button>
                  <DeviceKindSelect value={deviceKindValue(k, members)} onChange={v => changeKind(k, v)} label={t('What {name} is', { name: k.name })} legacy={!deviceKindValue(k, members)} />
                  <button className="icon-btn" onClick={() => revoke(k)} aria-label={t('Remove {name}', { name: k.name })}><TrashIcon width={16} height={16} /></button>
                </div>
              )}
              <WidgetKeys keys={widgetsUnder(all, { keyId: k.id })} onChanged={load} toast={toast} />
            </Fragment>
          ))}
        </div>
      ))}
      {unplaced.length > 0 && <div role="group" aria-labelledby="device-kind-widgets">
        <div className="settings-row-label device-kind-title" id="device-kind-widgets">{t('Widgets and Watch')}</div>
        <p className="settings-row-sub">{t("From the Kinwall app on a phone that isn't listed here, most made before Kinwall kept track of which phone. Remove any you don't recognize; the phone makes new ones when it signs in again.")}</p>
        <WidgetKeys keys={unplaced} onChanged={load} toast={toast} />
      </div>}
      <button className="add-row-btn" onClick={() => setAdding(true)}><PlusIcon width={20} height={20} />{t('Add a device with a code')}</button>

      {adding && (
        <Sheet title={t('Add a device with a code')} onClose={() => setAdding(false)}
          actions={<button className="btn btn-primary btn-block" onClick={pair} disabled={busy || code.length !== 6 || !name.trim()}>{busy ? t('Pairing…') : t('Add device')}</button>}>
          <p className="settings-row-sub" style={{ marginBottom: 14 }}>{t('On that device, open Kinwall, choose "Set up with a code", then enter the 6-digit code it shows. Scanning its QR code with your phone works too.')}</p>
          <div className="row-2">
            <div className="field">
              <label>{t('Code')}</label>
              <input
                type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6}
                value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                autoFocus
                style={{ letterSpacing: '0.2em', fontVariantNumeric: 'tabular-nums' }}
              />
            </div>
            <div className="field">
              <label>{t('Name')}</label>
              <input type="text" value={name} onChange={e => setName(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="pair-kind">{t('Who uses this device?')}</label>
            <DeviceKindSelect id="pair-kind" value={what} onChange={setWhat} />
            <p className="settings-row-sub">{deviceKindHint(what, members)} {t('Only a parent can change this later.')}</p>
            {pickedMember && <SeesFamilySwitch member={pickedMember} onSaved={() => reloadCore()} onError={m => toast(m, true)} />}
          </div>
        </Sheet>
      )}
    </Section>
  )
}

function WebhooksSection({ toast }: { toast: (m: string, persist?: boolean) => void }) {
  const dialog = useDialog()
  const [hooks, setHooks] = useState<Webhook[]>([])
  const [adding, setAdding] = useState(false)
  const [url, setUrl] = useState('')
  const [evs, setEvs] = useState<string[]>([])
  const [shown, setShown] = useState<{ url: string; secret: string } | null>(null)
  const [editing, setEditing] = useState<Webhook | null>(null)
  const load = () => { api.getWebhooks().then(setHooks).catch(() => {}) }
  const fields = (u: string, setU: (v: string) => void, e: string[], setE: (f: (s: string[]) => string[]) => void) => <>
    <div className="field"><label htmlFor="webhook-url">{t('URL')}</label><input id="webhook-url" type="url" value={u} onChange={x => setU(x.target.value)} placeholder="https://…" autoFocus /></div>
    <div className="field">
      <label>{t('Events')}</label>
      <div className="chip-row">
        {BUS_EVENTS.map(ev => (
          <button key={ev} type="button" className={`chip ${e.includes(ev) ? 'active' : ''}`} aria-pressed={e.includes(ev)} onClick={() => setE(s => s.includes(ev) ? s.filter(x => x !== ev) : [...s, ev])}>{ev}</button>
        ))}
      </div>
    </div>
  </>
  const saveEdit = async () => {
    if (!editing || !editing.url.trim() || editing.events.length === 0) return
    try { await api.updateWebhook(editing.id, { url: editing.url.trim(), events: editing.events }); setEditing(null); load(); toast(t('Saved: {title}', { title: editing.url.trim() })) }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save.'), true) }
  }
  useEffect(load, [])

  const create = async () => {
    if (!url.trim() || evs.length === 0) return
    try { const h = await api.createWebhook(url.trim(), evs); setShown({ url: h.url, secret: h.secret }); setAdding(false); setUrl(''); setEvs([]); load(); announce(t('Webhook added. Its secret is shown once.')) }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not add webhook'), true) }
  }
  const rotate = async (h: Webhook) => {
    if (!await dialog.confirm({ title: t('Rotate this secret?'), body: t('The old secret stops working immediately. Update the receiver with the new one.'), confirmLabel: tc('secret', 'Rotate') })) return
    try { const r = await api.rotateWebhookSecret(h.id); setShown({ url: r.url, secret: r.secret }); announce(t('New secret created. It is shown once.')) }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not rotate secret'), true) }
  }
  const copy = async (secret: string) => { try { await navigator.clipboard.writeText(secret); toast(t('Secret copied')) } catch { toast(t('Could not copy — select and copy manually'), true) } }
  const del = async (id: string, url: string) => { if (!await dialog.confirm({ title: t('Delete “{name}”?', { name: url }), confirmLabel: t('Delete'), danger: true })) return; try { await api.deleteWebhook(id); load() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not delete webhook'), true) } }

  return (
    <Section id="webhooks" title={t('Webhooks')} icon={<WebhookIcon width={16} height={16} />}>
      <p className="settings-row-sub">{t('Kinwall tells another app or service, at an address you give it, whenever something changes here, like a chore done or an event added.')}</p>
      {shown && (
        <div className="new-key-banner">
          <div style={{ fontWeight: 800, overflowWrap: 'anywhere' }}>{t('Signing secret for {url}', { url: shown.url })}</div>
          <input className="new-key-value" readOnly value={shown.secret} aria-label={t('Webhook signing secret')} onFocus={e => e.currentTarget.select()} />
          <div className="settings-row-sub">{t('Shown once. Use it to verify the X-Kinwall-Signature header.')}</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => copy(shown.secret)}>{t('Copy')}</button>
            <button className="btn btn-secondary" onClick={() => setShown(null)}>{t('Done')}</button>
          </div>
        </div>
      )}
      {hooks.map(h => (
        <div key={h.id} className="webhook-item">
          <div style={{ minWidth: 0 }}>
            <div className="settings-row-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.url}</div>
            <div className="settings-row-sub">{h.events.join(', ')}</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button className="link-btn" onClick={() => setEditing(h)} aria-label={t('Edit webhook {url}', { url: h.url })}>{t('Edit')}</button>
            <button className="link-btn" onClick={() => rotate(h)} aria-label={t('Rotate secret for {url}', { url: h.url })}>{t('Rotate secret')}</button>
            <button className="icon-btn" onClick={() => del(h.id, h.url)} aria-label={t('Delete webhook {url}', { url: h.url })}><TrashIcon width={16} height={16} /></button>
          </div>
        </div>
      ))}
      {adding ? (
        <div style={{ marginTop: 10 }}>
          {fields(url, setUrl, evs, setEvs)}
          <button className="btn btn-primary btn-block" onClick={create} disabled={!url.trim() || !evs.length}>{t('Add webhook')}</button>
        </div>
      ) : (
        <button className="add-row-btn" onClick={() => setAdding(true)}><PlusIcon width={20} height={20} />{t('New webhook')}</button>
      )}
      {editing && <Sheet title={t('Edit webhook')} onClose={() => setEditing(null)} actions={<>
        <button className="btn btn-secondary" onClick={() => setEditing(null)}>{t('Cancel')}</button>
        <button className="btn btn-primary" onClick={() => void saveEdit()} disabled={!editing.url.trim() || !editing.events.length}>{t('Save')}</button>
      </>}>
        {fields(editing.url, u => setEditing({ ...editing, url: u }), editing.events, f => setEditing({ ...editing, events: f(editing.events) }))}
        <p className="field-hint">{t('The signing secret stays the same.')}</p>
      </Sheet>}
    </Section>
  )
}

const EXPORT_VERSION = 1 // matches server/src/routes/data.ts
const MAX_IMPORT_BYTES = 10 * 1024 * 1024

function YourDataSection({ hostPortalUrl, toast, onImported }: { hostPortalUrl?: string; toast: (m: string, persist?: boolean) => void; onImported: () => void }) {
  const dialog = useDialog()
  const { parentDevice } = useApp()
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const download = async () => {
    setBusy(true)
    try {
      const url = URL.createObjectURL(await api.exportData())
      const a = document.createElement('a')
      a.href = url
      a.download = `kinwall-export-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not export'), true) } finally { setBusy(false) }
  }
  const importFile = async (file: File) => {
    if (file.size > MAX_IMPORT_BYTES) { toast(t('That file is larger than 10 MB, too big to import'), true); return }
    let data: any
    try { data = JSON.parse(await file.text()) } catch { toast(t("That file isn't a Kinwall export (it isn't valid JSON)"), true); return }
    if (!data || typeof data !== 'object' || !Array.isArray(data.members) || !Array.isArray(data.calendars)) { toast(t("That file isn't a Kinwall export"), true); return }
    if (data.version !== EXPORT_VERSION) { toast(t('This export is version {version}; this Kinwall can only import version {supported}', { version: data.version, supported: EXPORT_VERSION }), true); return }
    const list = (k: string) => (Array.isArray(data[k]) ? data[k] : []) as { kind?: string; id?: string; calendarId?: string; items?: unknown[] }[]
    const localIds = new Set(list('calendars').filter(c => c.kind === 'local').map(c => c.id))
    const parts = [
      tn(list('members').length, '{n} member', '{n} members'),
      tn(list('events').filter(e => localIds.has(e.calendarId)).length, '{n} event', '{n} events'),
      tn(list('chores').length, '{n} chore', '{n} chores'),
      tn(list('lists').length, '{n} list', '{n} lists'),
      tn(list('categories').length, '{n} category', '{n} categories'),
    ]
    if (!await dialog.confirm({ title: t('Import this export?'), body: t('Merges {parts} into this family. Existing items with the same ids are updated.', { parts: parts.join(', ') }), confirmLabel: t('Import') })) return
    setImporting(true)
    try {
      const { imported: i, needsReconnect, skipped } = await api.importData(data)
      const reconnect = [...(needsReconnect.length ? [t('Reconnect these in Calendars (their settings are kept): {calendars}.', { calendars: needsReconnect.map(c => `${c.name} (${c.kind})`).join(', ') })] : []), ...importLeftOut(skipped)].map(x => ` ${x}`).join('')
      toast(`${t('Imported {members}, {events}, {chores}, {lists} ({items}).', { members: tn(i.members, '{n} member', '{n} members'), events: tn(i.events, '{n} event', '{n} events'), chores: tn(i.chores, '{n} chore', '{n} chores'), lists: tn(i.lists, '{n} list', '{n} lists'), items: tn(i.listItems, '{n} item', '{n} items') })}${reconnect}`, true)
      onImported()
    } catch (e) { toast(e instanceof ApiError ? t('Import failed: {error}', { error: e.message }) : t('Could not import'), true) } finally { setImporting(false) }
  }
  return (
    <Section id="your-data" title={t('Your data')} icon={<LockIcon width={16} height={16} />}>
      <p className="settings-row-sub">{t("Everything your family entered (members, chores, lists, your own calendars' events and settings) as one JSON file. Passwords and calendar logins aren't included. Importing merges a file back in: synced calendars keep their colors, members and event tags but need reconnecting once; passkeys and webhooks need setting up again.")}</p>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <button className="btn btn-secondary" onClick={download} disabled={busy}>{busy ? t('Preparing…') : t('Download export')}</button>
        <button className="btn btn-secondary" onClick={() => fileInput.current?.click()} disabled={importing}>{importing ? t('Importing…') : t('Import from a Kinwall export')}</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label={t('Kinwall export file')}
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f) }} />
        {hostPortalUrl && <a className="text-link" href={hostPortalUrl} target="_blank" rel="noreferrer">{t('Manage or delete this family')}</a>}
      </div>
      {/* Self-hosted: nothing in the app deletes the family; it goes with wherever Kinwall runs. */}
      {!hostPortalUrl && parentDevice && (
        <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
          <div className="settings-row-label">{t("Deleting your family's data")}</div>
          <p className="settings-row-sub">{t('Download an export first if you might want any of it back. Then delete it where Kinwall runs:')}</p>
          <ul className="settings-row-sub" style={{ margin: 0, paddingLeft: 20 }}>
            <li>{t('Docker: remove the container and its data folder (and any backups of it).')}</li>
            <li>{t('Cloudflare: delete the Worker and its D1 database.')}</li>
            <li>{t('Home Assistant: uninstall the add-on and remove its data.')}</li>
          </ul>
          <a className="text-link block-link" href={`${DOCS_URL}/your-data/deleting-everything`} target="_blank" rel="noopener">{t('How to delete everything')}</a>
        </div>
      )}
    </Section>
  )
}

const relativeTime = () => new Intl.RelativeTimeFormat(intlLocale(), { numeric: 'auto' })
function timeAgo(iso: string): string {
  const s = (new Date(iso).getTime() - Date.now()) / 1000
  for (const [unit, secs] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(s) >= secs) return relativeTime().format(Math.round(s / secs), unit)
  }
  return relativeTime().format(0, 'minute')
}

/** The family's security log: the latest event here, everything in a sheet (SecurityActivitySheet).
 * Only on parent devices (the Access tab); the server refuses everyone else. A push about a new
 * passkey links to section=security-activity, which opens the sheet. */
function SecurityActivitySection({ tick }: { tick: number }) {
  const [latest, setLatest] = useState<SecurityEvent | undefined | null>(null)
  const [open, setOpen] = useState(() => new URLSearchParams(location.hash.split('?')[1] || '').get('section') === 'security-activity')
  useEffect(() => { api.getSecurityEvents().then(page => setLatest(page[0])).catch(() => setLatest(undefined)) }, [tick])
  if (latest === null) return null
  return (
    <Section id="security-activity" title={t('Security activity')} icon={<LockIcon width={16} height={16} />}>
      <div className="settings-row">
        <div className="summary-body"><div className="settings-row-sub">{securityHint(latest)}</div></div>
        <div className="settings-inline-btns">
          <button className="btn btn-secondary" aria-label={t('View security activity')} aria-haspopup="dialog" onClick={() => setOpen(true)}>{tc('verb', 'View')}</button>
        </div>
      </div>
      {open && <SecurityActivitySheet onClose={() => setOpen(false)} />}
    </Section>
  )
}

// Actions taken by whoever hosts this instance. Self-hosters never have any, so it stays hidden.
function HostingActivitySection() {
  const [events, setEvents] = useState<HostEvent[]>([])
  useEffect(() => { api.getHostEvents().then(setEvents).catch(() => {}) }, [])
  if (events.length === 0) return null
  return (
    <Section id="hosting-activity" title={t('Hosting activity')} icon={<MonitorIcon width={16} height={16} />}>
      {events.map(e => (
        <div key={e.id} className="key-item">
          <div>
            <div className="settings-row-label">{e.action}</div>
            <div className="settings-row-sub">{[timeAgo(e.at), e.detail].filter(Boolean).join(' · ')}</div>
          </div>
        </div>
      ))}
    </Section>
  )
}
