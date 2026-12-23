// A person's insights (#/insights/{memberId}): their check-ins over time next to chores, activity
// and how busy their calendar was, with plain summaries and, after about 3 weeks, connections.
// Everything is worked out on the server (server/src/insights.ts); this page only draws it. Hand-rolled
// charts, to scale, in the member's color. Opens on their own device and parents' devices only; the
// server refuses everyone else (403), and this page says so kindly.
import { BackButton } from './PageHeading.tsx'
import { useEffect, useState, type ReactNode } from 'react'
import { Choose } from './PickField.tsx'
import { api, ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import { SLEEP } from './tempCheck.ts'
import { duration } from './profile.ts'
import { Bar } from './Profile.tsx'
import BatteryCard from './Battery.tsx'
import { batteryOn } from './battery.ts'
import { chartMax, confidenceLabel, keepCheckingIn, RANGES, shortDate, sleepPath, weekly, type Week } from './insights.ts'
import { formatTime } from './timeFormat.ts'
import type { InsightDay, InsightRange, Insights as InsightsData, Member } from './types.ts'
import { Face } from './Face'
import { msg, t, tm, tn } from './i18n.ts'

export default function Insights({ memberId }: { memberId?: string }) {
  const { members, meMemberId, refreshTick } = useApp()
  const member = members.find(m => m.id === memberId) ?? members.find(m => m.id === meMemberId)
  const [range, setRange] = useState<InsightRange>('4w')
  const [data, setData] = useState<InsightsData | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!member) return
    let canceled = false
    api.getInsights(member.id, range)
      .then(d => { if (!canceled) { setData(d); setError('') } })
      .catch(e => { if (!canceled) setError(e instanceof ApiError && e.status === 403 ? t("{name}'s insights are private. They open on {name}'s own device and parents' devices.", { name: member.name }) : e instanceof ApiError ? e.message : t("Couldn't load insights.")) })
    return () => { canceled = true }
  }, [member?.id, range, refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!member) return <div className="state-card">{t('No one in the family yet.')}</div>
  const shown = data?.memberId === member.id && data.range === range ? data : null
  return (
    <div className="profile insights scroll-y" style={{ ['--m' as string]: member.color }}>
      <div className="page-back"><BackButton href={`#/profile/${encodeURIComponent(member.id)}`} label={member.name} ariaLabel={t("Back to {name}'s profile", { name: member.name })} /></div>
      <section className="profile-top">
        <div className="profile-hero">
          <Face m={member} className="profile-avatar" aria-hidden="true" />
          <div>
            <h2 className="profile-name">{t("{name}'s insights", { name: member.name })}</h2>
            <p className="profile-meta">🔒 {member.grownUp ? t("Private to {name}'s own devices and parent devices.", { name: member.name }) : t('Just for {name}, and parents can see it too.', { name: member.name })}</p>
          </div>
        </div>
        {!error && (
          <div className="profile-actions">
            <label htmlFor="insights-range" className="sr-only">{t('Time range')}</label>
            <Choose hideLabel label={t('Time range')} id="insights-range" value={range} onChange={next => setRange(next as InsightRange)}
              options={RANGES.map(r => ({ value: r.key, label: tm(r.label) }))} />
          </div>
        )}
      </section>
      {error && <p className="snap-empty" role="alert">{error}</p>}
      {!shown && !error && <p className="snap-empty">{t('Loading…')}</p>}
      {shown && <Body member={member} d={shown} />}
    </div>
  )
}

function Body({ member, d }: { member: Member; d: InsightsData }) {
  const weeks = weekly(d.days)
  const any = (f: (x: InsightDay) => boolean) => d.days.some(f)
  const c = d.connections
  return (
    <div className="profile-grid">
      {batteryOn(member.tempCheck) && <BatteryCard member={member} full />}
      <Card id="in-summary" title={t('In short')} note={t('{day} to today', { day: shortDate(d.from) })}>
        <ul className="insights-summary">{d.summary.map(s => <li key={s.id}>{s.text}</li>)}</ul>
        {!member.tempCheck?.on && !any(x => x.checkedIn) && <p className="profile-note">{t('Check-in questions are off for {name}. A parent can turn them on in Settings → Family → Check-ins.', { name: member.name })}</p>}
      </Card>
      {(member.tempCheck?.on || c.daysWithCheckIns > 0) && <Card id="in-connections" title={t('Connections')} note={c.ready && c.list.length ? tn(c.daysWithCheckIns, '{n} day with check-ins', '{n} days with check-ins') : undefined}>
        {!c.ready && <p className="insights-wait">🌱 {keepCheckingIn(c.daysWithCheckIns)}</p>}
        {c.ready && c.list.length === 0 && <p className="insights-wait">{t('No clear connections yet. They show up here when a difference is big enough to notice.')}</p>}
        {c.list.length > 0 && (
          <ul className="insights-connections">
            {c.list.map(x => (
              <li key={x.id}>
                <span className={`insights-confidence ${x.confidence}`}>{confidenceLabel(x.confidence)}</span>
                <strong>{x.text}</strong>
                <span className="profile-note">{x.detail}</span>
              </li>
            ))}
          </ul>
        )}
        {c.list.length > 0 && <p className="profile-note">{t('These are things that happened together, not proof that one causes the other.')}</p>}
      </Card>}
      {any(x => !!x.sleep) && <Card id="in-sleep" title={t('Sleep')} wide><SleepChart days={d.days} /></Card>}
      {d.topFeelings.length > 0 && <Card id="in-feelings" title={t('Feelings')}><Feelings d={d} weeks={weeks} /></Card>}
      {any(x => x.goalSet) && <Card id="in-goals" title={t('Goals')} note={t('per week')}><GoalWeeks weeks={weeks} /></Card>}
      {any(x => x.chores > 0) && (
        <Card id="in-chores" title={t('Chores done')} note={t('per week')}>
          <WeekBars weeks={weeks} value={w => w.chores} label={n => tn(n, '{n} chore', '{n} chores')} />
        </Card>
      )}
      {any(x => x.activityMinutes > 0) && (
        <Card id="in-activity" title={t('Activity time')} note={t('per week')}>
          <WeekBars weeks={weeks} value={w => w.activityMinutes} label={n => duration(n * 60)} />
        </Card>
      )}
      {any(x => x.events > 0) && <Card id="in-busy" title={t('Busy days')} note={t('events per day')} wide><BusyChart days={d.days} /></Card>}
    </div>
  )
}

function Card({ id, title, note, wide = false, children }: { id: string; title: string; note?: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`board-card profile-card insights-card ${wide ? 'profile-wide' : ''}`} aria-labelledby={id}>
      <h3 id={id} className="snap-heading">{title} {note && <span>{note}</span>}</h3>
      {children}
    </section>
  )
}

/** First and last day under a chart. */
function Axis({ from, to }: { from: string; to: string }) {
  return <div className="insights-axis" aria-hidden="true"><span>{from}</span><span>{to}</span></div>
}

const SLEEP_W = 1000
const SLEEP_ROW = 32 // px per sleep answer; the plot is drawn 1:1 vertically

function SleepChart({ days }: { days: InsightDay[] }) {
  const answered = days.filter(x => x.sleep)
  const well = answered.filter(x => x.sleep === 'great' || x.sleep === 'good').length
  const h = SLEEP_ROW * 5
  return (
    <>
      <div className="insights-sleep">
        <ul className="insights-sleep-axis" aria-hidden="true">{SLEEP.map(s => <li key={s.key} style={{ height: SLEEP_ROW }}>{s.emoji} {tm(s.label)}</li>)}</ul>
        <svg className="insights-plot" viewBox={`0 0 ${SLEEP_W} ${h}`} preserveAspectRatio="none" style={{ height: h }} role="img"
          aria-label={t('Sleep over {days} days: well or great on {well} of {n} nights answered.', { days: days.length, well, n: answered.length })}>
          {SLEEP.map((s, i) => <line key={s.key} x1="0" x2={SLEEP_W} y1={SLEEP_ROW / 2 + i * SLEEP_ROW} y2={SLEEP_ROW / 2 + i * SLEEP_ROW} />)}
          <path d={sleepPath(days, SLEEP_W, h - SLEEP_ROW)} transform={`translate(0 ${SLEEP_ROW / 2})`} />
        </svg>
      </div>
      <Axis from={shortDate(days[0].date)} to={t('Today')} />
    </>
  )
}

function Feelings({ d, weeks }: { d: InsightsData; weeks: Week[] }) {
  const top = d.topFeelings
  const trend = top.slice(0, 4)
  return (
    <>
      {top.map(f => <Bar key={f.feeling} label={f.feeling} value={f.days} max={top[0].days} text={tn(f.days, '{n} day', '{n} days')} />)}
      {weeks.length > 1 && (
        <>
          <p className="profile-note">{t('Each week')}</p>
          <div className="insights-trend">
            {trend.map(f => (
              <div key={f.feeling} className="insights-trend-row" role="img" aria-label={t('{feeling}, days each week: {list}', { feeling: f.feeling, list: weeks.map(w => w.feelings[f.feeling] ?? 0).join(', ') })}>
                <span className="insights-trend-label">{f.feeling}</span>
                <span className="insights-mini">{weeks.map(w => <span key={w.from} style={{ height: `${((w.feelings[f.feeling] ?? 0) / 7) * 100}%` }} />)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}

const OUTCOME_PARTS = [
  { key: 'met', label: msg('Met'), cls: 'met' },
  { key: 'partly', label: msg('Partly'), cls: 'partly' },
  { key: 'no', label: msg('Not this time'), cls: 'no' },
  { key: 'open', label: msg('No check'), cls: 'open' },
] as const

function GoalWeeks({ weeks }: { weeks: Week[] }) {
  const set = weeks.reduce((s, w) => s + w.goals.set, 0)
  return (
    <>
      <div className="insights-bars" role="img" aria-label={t('Goals set each week, out of 7 days: {weeks}. {n} in all.', { weeks: weeks.map(w => t('{set} set, {met} met', { set: w.goals.set, met: w.goals.met })).join('; '), n: set })}>
        {weeks.map(w => (
          <span key={w.from} className="insights-col">
            <span className="insights-stack">
              {OUTCOME_PARTS.map(p => w.goals[p.key] > 0 && <span key={p.key} className={`insights-seg ${p.cls}`} style={{ height: `${(w.goals[p.key] / 7) * 100}%` }} />)}
            </span>
          </span>
        ))}
      </div>
      <Axis from={shortDate(weeks[0].from)} to={t('Last 7 days')} />
      <ul className="insights-legend" aria-hidden="true">{OUTCOME_PARTS.map(p => <li key={p.key}><span className={`insights-seg ${p.cls}`} />{tm(p.label)}</li>)}</ul>
    </>
  )
}

function WeekBars({ weeks, value, label }: { weeks: Week[]; value: (w: Week) => number; label: (n: number) => string }) {
  const max = chartMax(Math.max(...weeks.map(value)))
  const few = weeks.length <= 13
  return (
    <>
      <div className="insights-bars" role="img" aria-label={t('Each week: {list}.', { list: weeks.map(w => label(value(w))).join(', ') })}>
        {weeks.map(w => (
          <span key={w.from} className="insights-col">
            <span className="insights-seg met" style={{ height: `${(value(w) / max) * 100}%` }}>{few && value(w) > 0 && <span className="insights-val">{value(w)}</span>}</span>
          </span>
        ))}
      </div>
      <Axis from={shortDate(weeks[0].from)} to={t('Last 7 days')} />
    </>
  )
}

function BusyChart({ days }: { days: InsightDay[] }) {
  const max = chartMax(Math.max(...days.map(x => x.events)))
  const lates = days.filter(x => x.lastEventEnd && x.lastEventEnd > '20:00').length
  const w = 1000 / days.length
  const H = 100
  return (
    <>
      <svg className="insights-plot insights-busy" viewBox={`0 0 1000 ${H + 12}`} preserveAspectRatio="none" role="img"
        aria-label={`${t('Events each day, up to {n}.', { n: Math.max(...days.map(x => x.events)) })} ${tn(lates, '{n} evening with an event ending after {time}.', '{n} evenings with an event ending after {time}.', { time: formatTime('20:00', undefined, { hourOnly: true }) })}`}>
        <line x1="0" x2="1000" y1={H} y2={H} />
        {days.map((x, i) => x.events > 0 && <rect key={x.date} className="bar" x={i * w + w * 0.15} width={w * 0.7} y={H - (x.events / max) * H} height={(x.events / max) * H} />)}
        {days.map((x, i) => x.lastEventEnd && x.lastEventEnd > '20:00' && <rect key={`l${x.date}`} className="late" x={i * w + w * 0.15} width={w * 0.7} y={H + 4} height={8} />)}
      </svg>
      <Axis from={shortDate(days[0].date)} to={t('Today')} />
      <ul className="insights-legend" aria-hidden="true">
        <li><span className="insights-seg met" />{t('Events (top: {n})', { n: max })}</li>
        <li><span className="insights-seg late" />{t('Ended after {time}', { time: formatTime('20:00', undefined, { hourOnly: true }) })}</li>
      </ul>
    </>
  )
}
