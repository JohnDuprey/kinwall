import { Choose } from './PickField.tsx'
import { useBackClose } from './backStack.ts'
import { leaveRoutine } from './pageNavigation.ts'
import { formatDate, t, tn } from './i18n.ts'
import { useRoutineMode } from './useRoutineMode.ts'
import { useEffect, useState } from 'react'
import { api, ApiError, MOCK } from './api.ts'
import { useDialog } from './dialog.tsx'
import { announce } from './a11y.tsx'
import { freeTimeBlocker } from './freeTime.ts'
import type { RoutineState } from './routineMode.ts'
import type { RoutineNativeStatus } from './routineDevices.ts'
import { demoChild, routineDemoStep, setDemoChild } from './routineDemo.ts'
import { useApp } from './AppContext.tsx'

const GIVE = [15, 30, 60]

export default function RoutineMode() {
  const { children, parentDevice, picked, setPicked, memberId, state, error, native, setNative, nativeBusy, post, settings, remember, toast } = useRoutineMode()
  // The app's demo on a real device answers with demo: true (older apps never do); its walkthrough is for the first sample child.
  const [demoApp, setDemoApp] = useState(false)
  useEffect(() => { if (native?.demo) setDemoApp(true) }, [native])
  const dialog = useDialog()
  const [busy, setBusy] = useState(false)
  const clock = (iso: string) => formatDate(new Date(iso), { hour: 'numeric', minute: '2-digit' }, state?.timezone)
  const childName = children.find(m => m.id === memberId)?.name ?? ''
  // Give, end or use Free time, then show the server's new decision.
  const change = async (run: () => Promise<RoutineState>, done: (next: RoutineState) => string) => {
    setBusy(true)
    try { const next = await run(); remember(memberId, next); const said = done(next); toast(said); announce(said) } catch (e) { toast(e instanceof ApiError || e instanceof Error ? e.message : t("Couldn't change Free time."), true) } finally { setBusy(false) }
  }
  const until = (next: RoutineState) => next.bonus?.until ? t('Free time until {time}.', { time: clock(next.bonus.until) }) : t('Saved.')
  const endGrant = async (id: string, minutes: number) => {
    if (!await dialog.confirm({ title: t('End this Free time now?'), body: t('{name} loses the rest of these {n} minutes.', { name: childName, n: minutes }), confirmLabel: t('End now') })) return
    await change(() => api.endFreeTime(memberId, id), () => t('Free time ended.'))
  }
  const blocker = state && freeTimeBlocker(state)
  useBackClose(() => leaveRoutine())
  const schoolLinks = state?.schoolLinkDomains ?? state?.allowedWebDomains ?? []
  if (!settings.features.chores) return <div className="content"><p>{t('Turn on chores to use routine mode.')}</p></div>
  return <div className="content scroll-y"><div className="routine-page">
    <button type="button" className="btn btn-secondary routine-back" onClick={() => leaveRoutine()}>{t('Back')}</button>
    <h1>{t('Free time')}</h1>
    {native?.simulator ? <p className="chip-static">{t('Simulator preview — apps are not blocked')}</p> : native?.preview && <p className="chip-static">{t('Preview — apps are not blocked')}</p>}
    <p>{t('Finish today’s required chores to unlock the apps your family has chosen.')}</p>
    {parentDevice && <label className="field">{t('Child')}<Choose hideLabel label={t('Child')} value={picked} onChange={next => { setPicked(next); setNative(null) }} sheet
      options={children.map(m => ({ value: m.id, label: m.name }))} /></label>}
    {!memberId && <p>{t('A grown-up needs to assign this device to a child first.')}</p>}
    {error && <p role="alert">{error}</p>}
    {state && <>
      {MOCK && demoApp && parentDevice && memberId === children[0]?.id && <DemoGuide memberId={memberId} name={childName} state={state} native={native} busy={nativeBusy} post={post} />}
      {MOCK && demoApp && !parentDevice && demoChild() === memberId && <DemoChildGuide name={childName} native={native} />}
      {schoolLinks.length > 0 && <section className="routine-card">
        <h2>{t('Allowed websites')}</h2>
        <p>{t('Open websites in the browser your grown-up kept available.')}</p>
        <div className="routine-school-links">{schoolLinks.map(domain => <a key={domain} className="btn btn-secondary" href={`https://${domain}`}>{domain}</a>)}</div>
      </section>}
      <section className="routine-card" aria-live="polite">
        <div className="routine-symbol" aria-hidden="true">{!state.enabled ? '○' : state.locked ? '🔒' : '✓'}</div>
        <h2>{!state.enabled ? t('Routine mode is off') : state.reason === 'bonus' && state.bonus?.until ? t('Bonus Free time until {time}', { time: clock(state.bonus.until) }) : state.reason === 'scheduled' ? t('Free time is available') : state.reason === 'bedtime' ? t('Free time is finished for today') : state.locked ? tn(state.remaining.length, 'One thing left before free time', '{n} things left before free time') : t('Ready for free time!')}</h2>
        <p>{t('{done} of {total} chores approved', { done: state.total - state.remaining.length, total: state.total })}</p>
        <progress aria-label={t('Approved chores')} max={Math.max(1, state.total)} value={state.total - state.remaining.length} />
        {state.allowedWebsitesOnly && <p>{t('Allowed websites are available during routine mode.')}</p>}
        <ul className="routine-list">{state.remaining.map(c => <li key={c.id}><span>{c.title}</span><span className="chip-static">{c.pending ? t('Waiting for a grown-up') : t('To do')}</span></li>)}</ul>
        <a className="btn btn-primary" href="#/chores">{t('Open chores')}</a>
        {state.reason === 'scheduled' && <p>{t('Routine mode starts at {time}.', { time: state.effectiveStart ?? state.start ?? '00:00' })}</p>}
        <p className="settings-row-sub">{state.bonus?.until && state.bonus.grantedMinutesToday > 0
          ? t('Free time ends at {time}, including bonus time.', { time: clock(state.bonus.until) })
          : t('Free time ends at {time}, using your family’s timezone.', { time: state.effectiveCutoff ?? state.cutoff })}</p>
      </section>
      {state.enabled && !!state.bonus?.bankedMinutes && <section className="routine-card" aria-labelledby="routine-saved">
        <h2 id="routine-saved">{tn(state.bonus.bankedMinutes, 'One minute of Free time saved', '{n} minutes of Free time saved')}</h2>
        <p>{t('Free time rewards wait here until you use them. The minutes start when you tap Use now.')}</p>
        {state.bonus.usableNow
          ? <button type="button" className="btn btn-primary" disabled={busy} onClick={() => change(() => api.useFreeTime(memberId), until)}>{t('Use now')}</button>
          : <p className="chip-static">{blocker}</p>}
      </section>}
      {parentDevice && state.enabled && <section className="routine-card" aria-labelledby="routine-give">
        <h2 id="routine-give">{t('Give {name} more Free time', { name: childName })}</h2>
        <p>{t('Starts now, or after the Free time {name} already has. It works on all their devices and ends by midnight.', { name: childName })}</p>
        <div className="routine-give">{GIVE.map(n => <button key={n} type="button" className="btn btn-secondary" disabled={busy} onClick={() => change(() => api.grantFreeTime(memberId, n), next => t('{n} more minutes for {name}. {until}', { n, name: childName, until: until(next) }))}>{t('+{n} min', { n })}</button>)}</div>
        {!!state.bonus?.grants.length && <ul className="routine-list">{state.bonus.grants.map(g => <li key={g.id}>
          <span>{t('{start} to {end}', { start: clock(g.startsAt), end: clock(g.endsAt) })} · {g.source === 'parent' ? t('from a grown-up') : t('a Free time reward')}</span>
          {Date.parse(g.endsAt) > Date.parse(state.checkedAt) && <button type="button" className="btn btn-secondary routine-end" disabled={busy} onClick={() => endGrant(g.id, g.minutes)}>{t('End now')}</button>}
        </li>)}</ul>}
      </section>}
    </>}
  </div></div>
}

/** Try the demo on an iPhone or iPad: this device plays both the grown-up and the child, so each
 * step says which one you are. Apple's own Screen Time prompt appears in the first step. */
function DemoGuide({ memberId, name, state, native, busy, post }: { memberId: string; name: string; state: RoutineState; native: RoutineNativeStatus | null; busy: boolean; post(action: string, payload?: unknown): void }) {
  const { reloadCore, toast } = useApp()
  const [switching, setSwitching] = useState(false)
  const step = routineDemoStep(native)
  // The child's own view, with the apps paused: sample bonus Free time still to come ends first.
  const seeAsChild = async () => {
    setSwitching(true)
    try {
      for (const g of state.bonus?.grants ?? []) if (Date.parse(g.endsAt) > Date.now()) await api.endFreeTime(memberId, g.id)
      setDemoChild(memberId)
      reloadCore()
    } catch (e) { toast(e instanceof Error ? e.message : t("Couldn't change Free time."), true) } finally { setSwitching(false) }
  }
  return <section className="routine-card" aria-labelledby="routine-demo">
    {step === 'approve' ? <>
      <h2 id="routine-demo">{t('Demo: pretend this device belongs to {name}', { name })}</h2>
      <p>{t('In a family, a grown-up approves Screen Time on the child’s own iPhone or iPad. In the demo, this device plays both parts. Leaving the demo removes everything it set up.')}</p>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => post('authorize', state)}>{busy ? t('Please wait…') : t('Approve Screen Time with a grown-up')}</button>
    </> : step === 'choose' ? <>
      <h2 id="routine-demo">{t('Now you’re the parent')}</h2>
      <p>{native?.preview ? t('Screen Time wasn’t approved, so this is a preview and nothing is blocked. Choose sample apps for {name}.', { name }) : t('Choose the apps on this device that pause until {name}’s chores are done.', { name })}</p>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => post('chooseApps', state)}>{busy ? t('Please wait…') : t('Choose apps for {name}', { name })}</button>
    </> : <>
      <h2 id="routine-demo">{t('See it as {name}', { name })}</h2>
      <p>{native?.preview ? t('This is a preview, so nothing is blocked on this device.') : native?.locked ? t('{name}’s chosen apps are paused now.', { name }) : state.reason === 'bonus' ? t('{name}’s apps are open during bonus Free time.', { name }) : t('{name}’s chores are done, so the apps stay open until Free time ends.', { name })}</p>
      <p>{t('Switch to {name}’s own view of Free time, as on {name}’s iPad. Any bonus Free time ends first, so the apps pause until {name}’s chores are done.', { name })}</p>
      <button type="button" className="btn btn-primary" disabled={busy || switching} onClick={() => void seeAsChild()}>{switching ? t('Please wait…') : t('See it as {name}', { name })}</button>
      <button type="button" className="btn btn-secondary" disabled={busy || switching} onClick={() => post('chooseApps', state)}>{busy ? t('Please wait…') : t('Choose apps for {name}', { name })}</button>
      <p className="settings-row-sub">{t('Leave the demo to remove every restriction it set.')}</p>
    </>}
  </section>
}

/** The demo as the child's own device (setDemoChild): what the apps are doing, and the way back. */
function DemoChildGuide({ name, native }: { name: string; native: RoutineNativeStatus | null }) {
  const { reloadCore } = useApp()
  return <section className="routine-card" aria-labelledby="routine-demo">
    <h2 id="routine-demo">{t('You’re seeing {name}’s view', { name })}</h2>
    <p>{native?.preview ? t('This is a preview, so nothing is blocked on this device.') : native?.locked
      ? t('{name}’s chosen apps are paused. Open one from the Home Screen to see. To unlock them, finish {name}’s chores: tick them off in Chores, or go back to the parent view to tick them off and approve the ones waiting for a grown-up.', { name })
      : t('{name}’s apps are open. They pause again when Free time ends.', { name })}</p>
    <button type="button" className="btn btn-secondary" onClick={() => { setDemoChild(null); reloadCore() }}>{t('Back to the parent view')}</button>
  </section>
}
