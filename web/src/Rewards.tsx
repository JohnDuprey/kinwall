// Rewards: things a parent sets up ("🍿 Movie night, 100 points") that a member spends chore points
// on (server: routes/rewards.ts). Points are earned on Chores and spent here: the screen shows one
// member's balance, their goal, what they can get now and what they're saving for, requests
// waiting for a grown-up, and a way into the sticker shop. Several people can split one reward. Parents also decide on requests (the
// same queue as Chores' "To approve") and add, edit and archive rewards here.
import { useEffect, useState } from 'react'
import { Choose } from './PickField.tsx'
import { MilestonesPanel } from './Milestones.tsx'
import { api, ApiError } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { useDialog } from './dialog.tsx'
import { announce, Segmented, Switch } from './a11y.tsx'
import Sheet from './Sheet.tsx'
import { AnyEmojiField } from './AnyEmojiField.tsx'
import { isSingleEmoji } from './emoji.ts'
import { ApprovalQueue } from './Approvals.tsx'
import type { Member, PointEntry, Redemption, RedemptionStatus, Reward, RewardLimit } from './types.ts'
import { Face, ChipFace } from './Face'
import { evenSplit, movePoints, shareText } from './rewardSplit.ts'
import { PointsStepper } from './ChoreSuggest.tsx'
import CountdownEditSheet from './CountdownEdit.tsx'
import RewardsOverview from './RewardsOverview.tsx'
import HolidayShopSection from './HolidayShop.tsx'
import { CountdownDays } from './CountdownGift.tsx'
import type { Countdown, HolidayShop } from './countdown.ts'
import { EditIcon, MinusIcon, PlusIcon } from './icons.tsx'
import { DAY, formatDate, intlLocale, msg, t, tc, tm, tn } from './i18n.ts'
import { rich } from './rich.tsx'
import { freeTimeBlocker } from './freeTime.ts'
import type { RoutineState } from './routineMode.ts'
import { everyoneWord, familyOf } from './family.ts'

const rewardLabel = (r: { emoji: string | null; title: string }) => (r.emoji ? `${r.emoji} ${r.title}` : r.title)
/** A translated sentence with its {placeholders} filled by elements (a bold name, a link). */
const allGone = (r: Reward) => r.stock === 0 // the family's stock is used up
/** A drop still ahead: kids see a surprise (cost and time, not what it is) and can save for it, but can't get it yet. */
const isComing = (r: Reward) => !!r.dropsAt && Date.parse(r.dropsAt) > Date.now()
/** A time as a datetime-local input's value, in this device's time. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
const dropText = (iso: string) => formatDate(new Date(iso), { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const usedUp = (r: Reward) => allGone(r) || (!!r.limit && (r.used ?? 0) >= r.limit.count)

const FREE_MINUTES = [15, 30, 60]
const STATUS_TEXT: Record<RedemptionStatus, string> = { pending: msg('Waiting for OK'), approved: msg('Approved!'), given: msg('Given'), declined: msg('Not this time') }
const FREE_STATUS_TEXT: Partial<Record<RedemptionStatus, string>> = { approved: msg('Saved'), given: msg('Used') }

/** One tap on an empty Rewards screen adds one of these (a parent can edit it after), titled in
 * the screen's language. */
const SUGGESTIONS: Partial<Reward>[] = [
  { emoji: '🍿', title: msg('Pick the movie'), cost: 30 },
  { emoji: '📺', title: msg('15 min screen time'), cost: 10, limit: { count: 3, period: 'day' } },
  { emoji: '🌙', title: msg('Stay up 15 minutes'), cost: 20, limit: { count: 1, period: 'day' } },
  { emoji: '🍦', title: msg('Ice cream trip'), cost: 50 },
]

/** The Rewards screen (#/rewards, #/rewards/<memberId>): whose rewards, then the panel. A device
 * that belongs to one member shows only theirs, whatever the link says. A parent's device opens on
 * Everyone (RewardsOverview.tsx) until a person is picked. */
export default function Rewards({ memberId: fromUrl }: { memberId?: string }) {
  const { members: allMembers, selectedMemberId, meMemberId, parentDevice, reloadCore } = useApp()
  const members = familyOf(allMembers) // not helpers (family.ts)
  const choices = !parentDevice && meMemberId ? members.filter(m => m.id === meMemberId) : members
  const everyone = parentDevice && !choices.some(m => m.id === fromUrl)
  const memberId = everyone ? null : [fromUrl, selectedMemberId, meMemberId].find(id => choices.some(m => m.id === id)) ?? choices[0]?.id
  const member = choices.find(m => m.id === memberId) ?? null
  const [managing, setManaging] = useState(false)
  const [managed, setManaged] = useState(0) // reloads the panel after Manage rewards
  return (
    <div className="stickers rewards-frame">
    {/* One scroll for the whole screen, chips included, so a visible scrollbar narrows the header and the cards alike. */}
    <div className="rewards-screen scroll-y">
      {(choices.length > 1 || parentDevice) && (
        <div className={`stickers-head ${parentDevice ? 'rewards-head-parent' : ''}`}>
          <div className="chip-row stickers-members" role="group" aria-label={t('Whose rewards?')}>
            {parentDevice && (
              <button className={`chip ${everyone ? 'active' : ''}`} aria-pressed={everyone} onClick={() => { location.replace('#/rewards'); announce(t('Everyone')) }}>
                <span className="stickers-avatar rw-everyone" aria-hidden="true">🌟</span>{t('Everyone')}
              </button>
            )}
            {choices.map(m => (
              <button key={m.id} className={`chip ${m.id === memberId ? 'active' : ''}`} aria-pressed={m.id === memberId}
                style={{ ['--chip-color' as string]: m.color }} onClick={() => { location.replace(`#/rewards/${m.id}`); announce(t("{name}'s rewards", { name: m.name })) }}>
                <Face m={m} className="stickers-avatar" aria-hidden="true" />{m.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {managing && <RewardsManageSheet onClose={() => { setManaging(false); setManaged(n => n + 1); reloadCore() }} />}
      {everyone ? <RewardsOverview key={managed} onManage={() => setManaging(true)} /> : member ? <RewardsPanel key={`${member.id}:${managed}`} member={member} /> : <div className="stickers-empty"><p>{t('Add a family member in Settings to use rewards.')}</p></div>}
    </div>
    {parentDevice && <button className="fab" onClick={() => setManaging(true)} aria-haspopup="dialog" aria-label={t('Manage rewards')}><EditIcon /></button>}
    </div>
  )
}

/** One member's balance, goal, rewards (ready now / keep saving / used up), requests and history. */
function RewardsPanel({ member }: { member: Member }) {
  const { refreshTick, reloadCore, toast, parentDevice, settings, meMemberId, members } = useApp()
  const dialog = useDialog()
  const [rewards, setRewards] = useState<Reward[] | null>(null)
  const [history, setHistory] = useState<Redemption[]>([])
  const [balance, setBalance] = useState(member.balance)
  const [adding, setAdding] = useState(false)
  const [splitting, setSplitting] = useState<Reward | null>(null)
  const [ledger, setLedger] = useState(false)
  useEffect(() => { setBalance(member.balance) }, [member.balance])

  const load = () => {
    let canceled = false
    Promise.all([api.getRewards({ memberId: member.id }), api.getRedemptions({ memberId: member.id, limit: 8 })])
      .then(([r, h]) => { if (!canceled) { setRewards(r); setHistory(h) } })
      // A background refresh that fails keeps what's showing; only a first load says so, and briefly
      // (a toast that stays would follow the kid to every other tab).
      .catch(() => { if (!canceled && rewards === null) toast(t("Couldn't load rewards.")) })
    return () => { canceled = true }
  }
  useEffect(load, [member.id, refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps
  const [shop, setShop] = useState<HolidayShop | null>(null)
  useEffect(() => { api.getHolidayShop().then(setShop).catch(() => { /* no shop section */ }) }, [refreshTick])

  const goalId = member.rewardGoal?.rewardId ?? null
  const saveFor = async (next: string | null, title: string) => {
    try {
      await api.setRewardGoal(member.id, next)
      announce(next ? t('Saving for {title}', { title }) : t('Goal cleared'))
      reloadCore()
    } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't change the goal."), true) }
  }
  const setGoal = (r: Reward) => saveFor(goalId === r.id ? null : r.id, r.title)

  const redeem = async (r: Reward) => {
    const waits = r.needsApproval && !parentDevice
    const left = balance - r.cost
    const g = member.rewardGoal
    const goalLine = g && g.rewardId !== r.id && left < g.cost ? t('Saving for {reward} will be {points} away.', { reward: rewardLabel(g), points: tn(g.cost - left, '{n} point', '{n} points') }) : ''
    const promiseLine = promisedTotal > left ? t('That leaves too few for the {n} promised to {names}.', { n: promisedTotal, names: new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(promised.map(x => x.to)) }) : ''
    if (!await dialog.confirm({
      title: t('Spend {points} on {reward}?', { points: tn(r.cost, '{n} point', '{n} points'), reward: rewardLabel(r) }),
      body: [t('{name} will have {n} left.', { name: member.name, n: left }), goalLine, promiseLine, waits && t('A grown-up will OK it first.')].filter(Boolean).join(' '),
      confirmLabel: t('Get it'),
    })) return
    try {
      const res = await api.redeemReward(r.id, member.id)
      setBalance(res.balance)
      const said = res.redemption.status === 'pending' ? t('Asked for {title}. Waiting for a grown-up.', { title: r.title }) : t('{title}: enjoy!', { title: r.title })
      toast(said)
      announce(said)
      load()
      reloadCore()
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Couldn't get {title}.", { title: r.title }), true)
      load()
    }
  }

  // A kid's own device cancels a request still waiting for a grown-up; the points come back.
  const ownDevice = !parentDevice && meMemberId === member.id
  const cancelRequest = async (h: Redemption) => {
    const mine = h.shares?.[0].points ?? h.cost // a waiting split has only taken the asker's share
    if (!await dialog.confirm({
      title: t('Cancel the request for {reward}?', { reward: rewardLabel(h) }),
      body: t('{name} gets the {points} back.', { name: member.name, points: tn(mine, '{n} point', '{n} points') }),
      confirmLabel: t('Cancel request'),
      cancelLabel: t('Keep it'),
    })) return
    try {
      const res = await api.cancelRedemption(h.id)
      setBalance(res.balance)
      const said = t('Canceled: {title}. {points} back.', { title: h.title, points: tn(mine, '{n} point', '{n} points') })
      toast(said)
      announce(said)
    } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't cancel {title}.", { title: h.title }), true) }
    load()
    reloadCore()
  }

  const addSuggestion = async (s: Partial<Reward>) => {
    try {
      const title = tm(s.title!)
      await api.createReward({ memberIds: [], needsApproval: true, limit: null, ...s, title })
      announce(t('Added {title}', { title }))
      load()
    } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't add the reward."), true) }
  }

  const goal = member.rewardGoal ?? null
  const all = rewards ?? []
  // The server sends holiday shop rewards only while the shop is open; they get their own section.
  const shopItems = all.filter(r => r.holiday)
  const list = all.filter(r => !r.holiday)
  // Shares of someone else's split still waiting for a yes: not taken yet, but promised.
  const promised = history.filter(h => h.status === 'pending' && h.memberId !== member.id && h.shares)
    .flatMap(h => h.shares!.filter(x => x.memberId === member.id).map(x => ({ points: x.points, to: members.find(m => m.id === h.memberId)?.name ?? 'someone', h })))
  const promisedTotal = promised.reduce((n, x) => n + x.points, 0)
  const groups = [
    { key: 'ready', title: t('Ready now'), items: list.filter(r => !isComing(r) && !usedUp(r) && r.cost <= balance) },
    { key: 'saving', title: t('Keep saving'), items: list.filter(r => !isComing(r) && !usedUp(r) && r.cost > balance) },
    { key: 'coming', title: t('Coming soon'), items: list.filter(isComing) },
    { key: 'used', title: t('All used up for now'), items: list.filter(r => !isComing(r) && usedUp(r)) },
  ].filter(g => g.items.length)
  // Parents see every request in the queue above, so theirs isn't repeated.
  const waiting = parentDevice ? [] : history.filter(h => h.status === 'pending')
  const handOver = parentDevice ? [] : history.filter(h => h.status === 'approved' && !h.freeMinutes) // said yes (or needed no OK): a grown-up hands it over
  const savedFree = history.filter(h => h.status === 'approved' && h.freeMinutes && h.memberId === member.id) // Free time: saved until Use now
  const [routine, setRoutine] = useState<RoutineState | null>(null)
  useEffect(() => { if (savedFree.length && !member.grownUp) api.getRoutineMode(member.id).then(setRoutine).catch(() => setRoutine(null)) }, [member.id, savedFree.length, refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps
  const startFree = async () => {
    try {
      const next = await api.useFreeTime(member.id)
      setRoutine(next)
      const said = next.bonus?.until ? t('Free time until {time}.', { time: formatDate(new Date(next.bonus.until), { hour: 'numeric', minute: '2-digit' }, next.timezone) }) : t('Free time started.')
      toast(said)
      announce(said)
      load()
    } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't start Free time."), true) }
  }
  const past = history.filter(h => h.status === 'given' || (h.status === 'declined' && (parentDevice || ownDevice)))

  // Others this reward is for, who could chip in.
  const helpers = (r: Reward) => members.filter(m => m.id !== member.id && m.balance > 0 && (!r.memberIds.length || r.memberIds.includes(m.id)))
  const canSplit = (r: Reward) => !r.freeMinutes && balance > 0 && helpers(r).length > 0 && helpers(r).reduce((n, m) => n + m.balance, balance) >= r.cost
  const card = (r: Reward) => {
    const short = r.cost - balance
    const isGoal = goalId === r.id
    // Not dropped yet: a surprise here even on a grown-up's device, which a kid may be looking at.
    const surprise = isComing(r)
    return (
      <li key={r.id} className={`sticker-pack reward-card ${isGoal ? 'goal' : ''} ${surprise ? 'reward-surprise' : ''}`}>
        <span className="sticker-pack-cover" aria-hidden="true">{surprise ? '🎁' : r.emoji ?? '🎁'}</span>
        <span className="sticker-pack-name">{surprise ? t('Surprise') : r.title}</span>
        <span className="reward-meta">
          {tn(r.cost, '{n} point', '{n} points')}
          {!!r.freeMinutes && !surprise && <> · {t('{n} min of Free time', { n: r.freeMinutes })}</>}
          {r.stock != null && r.stock > 0 && <> · {tn(r.stock, '{n} left', '{n} left')}</>}
          {r.limit && !usedUp(r) && <> · {r.limit.period === 'day' ? t('{used} of {n} today', { used: r.used ?? 0, n: r.limit.count }) : r.limit.period === 'week' ? t('{used} of {n} this week', { used: r.used ?? 0, n: r.limit.count }) : t('{used} of {n}', { used: r.used ?? 0, n: r.limit.count })}</>}
        </span>
        {short > 0 && !usedUp(r) && <Meter have={balance} need={r.cost} color={member.color} />}
        <button className={`reward-goal-btn ${isGoal ? 'on' : ''}`} aria-pressed={isGoal} onClick={() => setGoal(surprise ? { ...r, title: t('Surprise') } : r)}>
          <span aria-hidden="true">{isGoal ? '★' : '☆'}</span> {isGoal ? t('Saving for this') : t('Save for this')}
        </button>
        {isComing(r)
          ? <span className="reward-state reward-coming">{t('Drops {when}', { when: dropText(r.dropsAt!) })}</span>
          : usedUp(r)
          ? <span className="reward-state">{allGone(r) ? t('All gone for now') : r.limit!.period === 'day' ? t("That's all for today") : r.limit!.period === 'week' ? t("That's all for this week") : t("That's all for you")}</span>
          : short > 0
            ? <span className="reward-state">{tn(short, '{n} more point', '{n} more points')}</span>
            : <button className="btn btn-primary" onClick={() => redeem(r)} aria-label={t('Get {title} for {points}', { title: r.title, points: tn(r.cost, '{n} point', '{n} points') })}>{t('Get it')}</button>}
        {!isComing(r) && !usedUp(r) && canSplit(r) && <button className="reward-goal-btn" onClick={() => setSplitting(r)} aria-label={t('Split {title} with others', { title: r.title })}>{t('Split it')}</button>}
      </li>
    )
  }

  return (
    <div className="stickers-shop rewards">
      <section className="rewards-hero" aria-label={t("{name}'s points", { name: member.name })}>
        <Face m={member} className="rewards-avatar" aria-hidden="true" />
        <div className="rewards-hero-text">
          <p className="rewards-balance">{rich(t('{name} has {points}'), { name: <strong>{member.name}</strong>, points: <strong className="rewards-points">{tn(balance, '{n} point', '{n} points')}</strong> })}</p>
          {promised.map(x => <p key={x.h.id} className="rewards-how rewards-promised">🤝 {t("{n} promised to {name}'s {reward}", { n: x.points, name: x.to, reward: rewardLabel(x.h) })}</p>)}
          <p className="rewards-how">{rich(settings.stickersEnabled ? t('Earn points by doing {chores}. Spend them on rewards and sticker packs.') : t('Earn points by doing {chores}. Spend them on rewards.'), { chores: <a href="#/chores">{t('chores')}</a> })}</p>
          <button type="button" className="link-btn rewards-ledger-btn" aria-haspopup="dialog" onClick={() => setLedger(true)}>{t('Points history')}</button>
        </div>
        {goal && (
          <div className="rewards-goal">
            <span className="rewards-goal-title">{t('Saving for {title}', { title: rewardLabel(goal) })}</span>
            <Meter have={balance} need={goal.cost} color={member.color} />
            <span className="rewards-goal-left">{balance >= goal.cost ? t('Ready! Tap Get it below.') : `${t('{have} of {need}', { have: balance, need: goal.cost })} · ${tn(goal.cost - balance, '{n} more point', '{n} more points')}`}</span>
            <button type="button" className="link-btn rewards-goal-stop" onClick={() => saveFor(null, '')}>{t('Stop saving')}</button>
          </div>
        )}
      </section>
      <CountdownDays member={member} />
      {shopItems.length > 0 && shop?.open && <HolidayShopSection shop={shop} member={member}>{shopItems.map(card)}</HolidayShopSection>}
      {parentDevice && <ApprovalQueue only="rewards" />}

      {waiting.length > 0 && (
        <section className="reward-history" aria-labelledby="reward-waiting-heading">
          <h3 id="reward-waiting-heading" className="snap-heading">{t('Waiting for a grown-up')}</h3>
          <ul className="snap-list">{waiting.map(h => <HistoryRow key={h.id} h={h} onCancel={ownDevice && h.memberId === member.id ? () => cancelRequest(h) : undefined} />)}</ul>
        </section>
      )}

      {savedFree.length > 0 && (
        <section className="reward-history" aria-labelledby="reward-free-heading">
          <h3 id="reward-free-heading" className="snap-heading">{t('Saved Free time')}</h3>
          <ul className="snap-list">{savedFree.map(h => <HistoryRow key={h.id} h={h} />)}</ul>
          {routine?.bonus?.usableNow
            ? <button className="btn btn-primary reward-use" onClick={startFree}>{t('Use {n} min now', { n: routine.bonus.nextMinutes ?? savedFree[savedFree.length - 1].freeMinutes! })}</button>
            : routine && <p className="snap-meta">{freeTimeBlocker(routine)}</p>}
        </section>
      )}

      {handOver.length > 0 && (
        <section className="reward-history" aria-labelledby="reward-handover-heading">
          <h3 id="reward-handover-heading" className="snap-heading">{t('Ask a grown-up to hand it over')}</h3>
          <ul className="snap-list">{handOver.map(h => <HistoryRow key={h.id} h={h} />)}</ul>
        </section>
      )}

      {rewards && all.length === 0 && (
        <div className="empty-card rewards-empty">
          <span className="emoji" aria-hidden="true">🎁</span>
          <p><strong>{t('No rewards for {name} yet.', { name: member.name })}</strong></p>
          {parentDevice ? <>
            <p>{t("Rewards are treats your family's points can buy. Tap one to add it, or make your own.")}</p>
            <div className="chip-row rewards-suggestions">
              {SUGGESTIONS.map(s => (
                <button key={s.title} className="chip" onClick={() => addSuggestion(s)} aria-label={t('Add {title}, {points}', { title: tm(s.title!), points: tn(s.cost!, '{n} point', '{n} points') })}>
                  {s.emoji} {tm(s.title!)} · {t('{n} pts', { n: s.cost! })}
                </button>
              ))}
            </div>
            <button className="btn btn-primary" onClick={() => setAdding(true)}>{t('Add your own')}</button>
          </> : <p>{t('A grown-up can add some. Keep doing chores to save up points!')}</p>}
        </div>
      )}

      {groups.map(g => (
        <section key={g.key} className="rewards-group" aria-labelledby={`rewards-${g.key}`}>
          <h3 id={`rewards-${g.key}`} className="snap-heading">{g.title}</h3>
          <ul className="sticker-packs">{g.items.map(card)}</ul>
        </section>
      ))}

      {/* After what can be spent now: milestones are the long game. */}
      <MilestonesPanel memberId={member.id} />

      {settings.stickersEnabled && (
        <a className="rewards-stickers" href={`#/activities/stickers?member=${member.id}&tab=shop`}>
          <span className="rewards-stickers-icon" aria-hidden="true">🛍️</span>
          <span><strong>{t('Sticker packs')}</strong><span className="snap-meta">{t("Spend points on stickers for {name}'s sticker book", { name: member.name })}</span></span>
        </a>
      )}

      {past.length > 0 && (
        <section className="reward-history" aria-labelledby="reward-history-heading">
          <h3 id="reward-history-heading" className="snap-heading">{t('Recent')}</h3>
          <ul className="snap-list">{past.map(h => <HistoryRow key={h.id} h={h} />)}</ul>
        </section>
      )}
      {splitting && <SplitSheet reward={splitting} member={{ ...member, balance }} onClose={() => setSplitting(null)}
        onDone={res => { setSplitting(null); setBalance(res.balance); load(); reloadCore() }} />}
      {ledger && <PointsHistorySheet member={member} onClose={() => setLedger(false)} />}
      {adding && <RewardEditSheet reward={null} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load() }} />}
    </div>
  )
}

export function Meter({ have, need, color }: { have: number; need: number; color: string }) {
  return <span className="board-meter reward-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, (Math.max(0, have) / need) * 100)}%`, background: color }} /></span>
}

function HistoryRow({ h, onCancel }: { h: Redemption; onCancel?: () => void }) {
  const { members: allMembers } = useApp()
  const members = familyOf(allMembers) // not helpers (family.ts)
  const cost = h.shares ? `${tn(h.cost, '{n} point', '{n} points')}: ${shareText(h.shares, id => members.find(m => m.id === id)?.name ?? t('Someone'))}` : tn(h.cost, '{n} point', '{n} points')
  return (
    <li className="reward-history-row">
      <span className="approve-emoji" aria-hidden="true">{h.emoji ?? '🎁'}</span>
      <span className="snap-main">
        <span className="snap-title">{h.title}</span>
        <span className="snap-meta">{formatDate(new Date(h.requestedAt), DAY)} · {cost}</span>
      </span>
      <span className={`reward-status ${h.status}`}>{tm((h.freeMinutes && FREE_STATUS_TEXT[h.status]) || STATUS_TEXT[h.status])}{h.status === 'declined' && h.note ? `: ${h.note}` : ''}</span>
      {onCancel && <button className="btn btn-secondary reward-cancel" onClick={onCancel} aria-label={t('Cancel the request for {title}', { title: h.title })}>{t('Cancel request')}</button>}
    </li>
  )
}

const STICKER_NAME = (id: string) => id[0].toUpperCase() + id.slice(1)

/** Where a member's points came from and went: the ledger (bonus points, check-ins, rewards, refunds,
 * sticker packs; the server's last 50) with chore points as one all-time line, since chores aren't
 * ledger entries. A sibling's own device gets the totals only (the server leaves the entries out). */
function PointsHistorySheet({ member, onClose }: { member: Member; onClose: () => void }) {
  const { toast } = useApp()
  const [data, setData] = useState<{ balance: number; earnedTotal: number; spentTotal: number; entries: PointEntry[] } | null>(null)
  const [titles, setTitles] = useState<Map<string, Redemption>>(new Map())
  useEffect(() => {
    api.getMemberPoints(member.id).then(setData).catch(() => toast(t("Couldn't load the points history."), true))
    api.getRedemptions({ memberId: member.id }).then(rs => setTitles(new Map(rs.map(r => [r.id, r])))).catch(() => { /* rows just say "A reward" */ })
  }, [member.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const what = (e: PointEntry) => {
    const r = e.ref ? titles.get(e.ref) : undefined
    const reward = r ? rewardLabel(r) : `🎁 ${t('A reward')}`
    switch (e.reason) {
      case 'bonus': return `⭐ ${e.note ? t('Bonus points: {note}', { note: e.note }) : t('Bonus points')}`
      case 'check_in': return `☀️ ${t('Daily check-in')}`
      case 'reward': return r?.shares ? t('{reward} (split)', { reward }) : reward
      case 'reward_refund': return `↩️ ${t('Points back: {title}', { title: r?.title ?? t('a reward') })}`
      case 'sticker_pack': return `🛍️ ${e.ref ? t('Sticker pack: {name}', { name: STICKER_NAME(e.ref) }) : t('Sticker pack')}`
      default: return e.reason
    }
  }
  // Chore points: everything earned that isn't a ledger entry. Only known while all the entries are here.
  const chores = data && data.entries.length < 50 ? data.earnedTotal - data.entries.reduce((n, e) => n + (e.amount > 0 && e.reason !== 'reward_refund' ? e.amount : 0), 0) : null
  const signed = (n: number) => (n > 0 ? `+${n}` : `−${-n}`)
  return (
    <Sheet title={t("{name}'s points", { name: member.name })} onClose={onClose}>
      {!data ? <p className="snap-empty">{t('Loading…')}</p> : <>
        <p className="settings-row-sub lib-intro">{tn(data.balance, '{n} point to spend · {earned} earned · {spent} spent, in all', '{n} points to spend · {earned} earned · {spent} spent, in all', { earned: data.earnedTotal, spent: data.spentTotal })}</p>
        <ul className="snap-list">
          {chores !== null && chores > 0 && (
            <li className="reward-history-row">
              <span className="snap-main"><span className="snap-title">✅ {t('Chores')}</span><span className="snap-meta">{t('All time')}</span></span>
              <span className="points-amount plus">{signed(chores)}</span>
            </li>
          )}
          {data.entries.map(e => (
            <li key={e.id} className="reward-history-row">
              <span className="snap-main"><span className="snap-title">{what(e)}</span><span className="snap-meta">{formatDate(new Date(e.at), DAY)}</span></span>
              <span className={`points-amount ${e.amount > 0 ? 'plus' : ''}`}>{signed(e.amount)}</span>
            </li>
          ))}
        </ul>
        {!data.entries.length && <p className="snap-empty">{t('No bonus points, check-ins or spending yet.')}</p>}
      </>}
    </Sheet>
  )
}

/** Split a reward: pick who chips in and how many points each (an even split to start), adding up
 * to the cost and nobody past their balance. Anywhere but a parent's device it waits for a grown-up,
 * who takes the others' shares when saying yes. */
function SplitSheet({ reward: r, member, onClose, onDone }: { reward: Reward; member: Member; onClose: () => void; onDone: (res: { redemption: Redemption; balance: number }) => void }) {
  const { members: allMembers, parentDevice, toast } = useApp()
  const members = familyOf(allMembers) // not helpers (family.ts)
  const others = members.filter(m => m.id !== member.id && (!r.memberIds.length || r.memberIds.includes(m.id)))
  const [ids, setIds] = useState(() => [member.id]) // nobody else until they're picked: chipping in is theirs to agree to
  const people = ids.map(id => id === member.id ? member : members.find(m => m.id === id)!)
  const [points, setPoints] = useState(() => evenSplit(r.cost, people))
  const [busy, setBusy] = useState(false)
  const pick = (id: string) => {
    const next = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]
    setIds(next)
    setPoints(evenSplit(r.cost, next.map(x => x === member.id ? member : members.find(m => m.id === x)!)))
  }
  const sum = ids.reduce((n, id) => n + (points[id] ?? 0), 0)
  const valid = ids.length > 1 && sum === r.cost && people.every(p => (points[p.id] ?? 0) >= 1 && points[p.id] <= p.balance)
  const status = ids.length < 2 ? t("Pick who's chipping in.") : sum === r.cost ? `✓ ${t('Adds up to {points}.', { points: tn(r.cost, '{n} point', '{n} points') })}` : sum < r.cost ? `⚠️ ${tn(r.cost - sum, '{n} more point to go.', '{n} more points to go.')}` : `⚠️ ${tn(sum - r.cost, '{n} point too many.', '{n} points too many.')}`
  const step = r.cost >= 50 ? 5 : 1
  const move = (id: string, delta: number) => setPoints(v => movePoints(v, people, id, delta, r.cost))
  const submit = async () => {
    setBusy(true)
    try {
      const res = await api.redeemReward(r.id, member.id, ids.map(id => ({ memberId: id, points: points[id] })))
      const said = res.redemption.status === 'pending' ? t('Asked for {title}. Waiting for a grown-up.', { title: r.title }) : t('{title}: enjoy!', { title: r.title })
      toast(said)
      announce(said)
      onDone(res)
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Couldn't get {title}.", { title: r.title }), true)
      setBusy(false)
    }
  }
  return (
    <Sheet title={t('Split {reward}', { reward: rewardLabel(r) })} onClose={onClose}
      actions={<button className="btn btn-primary" onClick={submit} disabled={!valid || busy}>{parentDevice ? t('Get it') : t('Ask a grown-up')}</button>}>
      <div className="field">
        <label id="split-who-label">{t("Who's chipping in?")}</label>
        <div className="chip-row" role="group" aria-labelledby="split-who-label">
          {others.map(m => (
            <button key={m.id} className={`chip ${ids.includes(m.id) ? 'active' : ''}`} aria-pressed={ids.includes(m.id)} style={{ ['--chip-color' as string]: m.color }} onClick={() => pick(m.id)}><ChipFace m={m} /> {m.name}</button>
          ))}
        </div>
      </div>
      <ul className="snap-list field">
        {people.map(p => (
          <li key={p.id} className="reward-history-row">
            <Face m={p} className="stickers-avatar" aria-hidden="true" />
            <span className="snap-main">
              <span className="snap-title">{p.name}</span>
              <span className={(points[p.id] ?? 0) > p.balance ? 'field-error reward-split-error' : 'snap-meta'}>{(points[p.id] ?? 0) > p.balance ? `⚠️ ${t('Only has {points}', { points: tn(p.balance, '{n} point', '{n} points') })}` : t('Has {points}', { points: tn(p.balance, '{n} point', '{n} points') })}</span>
            </span>
            {/* −/+ move points between people: the others' shares follow, so it keeps adding up. */}
            <div className="suggest-stepper reward-split-stepper" role="group" aria-label={t("{name}'s points", { name: p.name })}>
              <button type="button" className="icon-btn" aria-label={t('{n} fewer from {name}', { n: step, name: p.name })} disabled={(points[p.id] ?? 0) <= 1} onClick={() => move(p.id, -step)}><MinusIcon width={20} height={20} /></button>
              <span aria-live="polite">{points[p.id] ?? 0}</span>
              <button type="button" className="icon-btn" aria-label={t('{n} more from {name}', { n: step, name: p.name })} disabled={(points[p.id] ?? 0) >= p.balance} onClick={() => move(p.id, step)}><PlusIcon width={20} height={20} /></button>
            </div>
          </li>
        ))}
      </ul>
      <p className={sum !== r.cost && ids.length > 1 ? 'field-error reward-split-status' : 'field-hint'} aria-live="polite">{status}</p>
      <p className="field-hint">{parentDevice
        ? t("Everyone's points come off now.")
        : `${t('A grown-up will OK it first.')} ${t("{name}'s points come off now, everyone else's when a grown-up says yes.", { name: member.name })}`}</p>
    </Sheet>
  )
}

/** Parents: every reward, archived ones too, to add, edit, archive or restore. */
function RewardsManageSheet({ onClose }: { onClose: () => void }) {
  const { members: allMembers, toast, refreshTick } = useApp()
  const members = familyOf(allMembers) // not helpers (family.ts)
  const [all, setAll] = useState<Reward[]>([])
  const [editing, setEditing] = useState<Reward | 'new' | null>(null)
  const [countdown, setCountdown] = useState(false)
  const [cd, setCd] = useState<Countdown | null>(null)
  const load = () => {
    api.getRewards({ archived: true }).then(setAll).catch(() => toast(t("Couldn't load rewards."), true))
    api.getCountdown().then(setCd).catch(() => { /* the row still opens the setup */ })
  }
  useEffect(load, [refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps
  const forWho = (r: Reward) => r.memberIds.length ? r.memberIds.map(id => members.find(m => m.id === id)?.name).filter(Boolean).join(', ') : t('Everyone')
  const limitText = (r: Reward) => !r.limit ? '' : r.limit.period === 'day' ? t('up to {n} a day', { n: r.limit.count }) : r.limit.period === 'week' ? t('up to {n} a week', { n: r.limit.count }) : t('up to {n} in total each', { n: r.limit.count })
  return (
    <>
      <Sheet title={t('Rewards')} onClose={onClose} actions={<button className="btn btn-primary" onClick={() => setEditing('new')}>{t('Add reward')}</button>}>
        {all.length === 0 && <p className="snap-empty">{t('No rewards yet. Add a few things worth saving up for.')}</p>}
        <ul className="snap-list">
          <li>
            <button className="snap-row reward-manage-row" onClick={() => setCountdown(true)}>
              <span className="approve-emoji" aria-hidden="true">🎁</span>
              <span className="snap-main">
                <span className="snap-title">{cd?.start ? cd.title : t('Holiday countdown')}</span>
                <span className="snap-meta">{cd?.start
                  ? [t('On from {date}', { date: formatDate(new Date(`${cd.start}T12:00:00`), { month: 'short', day: 'numeric' }) }), tn(cd.days.length, '{n} day', '{n} days')].join(' · ')
                  : t('Off · a present to open each day, the same for every kid')}</span>
              </span>
            </button>
          </li>
        </ul>
        {[
          { key: 'holiday', title: t('Holiday shop · shows during the countdown'), items: all.filter(r => r.holiday) },
          { key: 'year', title: all.some(r => r.holiday) ? t('All year') : '', items: all.filter(r => !r.holiday) },
        ].filter(g => g.items.length).map(g => (
          <section key={g.key} aria-label={g.title || t('Rewards')}>
            {g.title && <h3 className="snap-heading">{g.title}</h3>}
            <ul className="snap-list">
          {g.items.map(r => (
            <li key={r.id}>
              <button className={`snap-row reward-manage-row ${r.active ? '' : 'archived'}`} onClick={() => setEditing(r)} aria-label={t('Edit {title}', { title: r.title })}>
                <span className="approve-emoji" aria-hidden="true">{r.emoji ?? '🎁'}</span>
                <span className="snap-main">
                  <span className="snap-title">{r.title}{r.active ? '' : ` ${t('(archived)')}`}</span>
                  <span className="snap-meta">{[tn(r.cost, '{n} point', '{n} points'), forWho(r), r.needsApproval ? t("needs a parent's OK") : t('no OK needed'), limitText(r), r.stock == null ? '' : r.stock === 0 ? t('all gone') : tn(r.stock, '{n} left', '{n} left'), isComing(r) ? t('drops {when}', { when: dropText(r.dropsAt!) }) : ''].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            </li>
          ))}
            </ul>
          </section>
        ))}
      </Sheet>
      {editing && <RewardEditSheet reward={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
      {countdown && <CountdownEditSheet onClose={() => { setCountdown(false); load() }} />}
    </>
  )
}

const REWARD_EMOJI = ['🍿', '🍦', '📺', '🎮', '🌙', '🍕', '🎨', '🏞️', '🧸', '💵']

function RewardEditSheet({ reward, onClose, onSaved }: { reward: Reward | null; onClose: () => void; onSaved: () => void }) {
  const { members: allMembers, toast } = useApp()
  const members = familyOf(allMembers) // not helpers (family.ts)
  const dialog = useDialog()
  const [title, setTitle] = useState(reward?.title ?? '')
  const [emoji, setEmoji] = useState(reward?.emoji ?? REWARD_EMOJI[0])
  const [cost, setCost] = useState(reward?.cost ?? 20)
  const [memberIds, setMemberIds] = useState<string[]>(reward?.memberIds ?? [])
  const [needsApproval, setNeedsApproval] = useState(reward?.needsApproval ?? true)
  const [freeTime, setFreeTime] = useState(!!reward?.freeMinutes)
  const [minutes, setMinutes] = useState(reward?.freeMinutes ?? 30)
  const [customMinutes, setCustomMinutes] = useState(!FREE_MINUTES.includes(reward?.freeMinutes ?? 30))
  const [holiday, setHoliday] = useState(reward?.holiday ?? false)
  const [shop, setShop] = useState<HolidayShop | null>(null)
  useEffect(() => { api.getHolidayShop().then(setShop).catch(() => { /* the hint stays general */ }) }, [])
  const [limited, setLimited] = useState(!!reward?.limit)
  const [stocked, setStocked] = useState(reward?.stock != null)
  const [stock, setStock] = useState(reward?.stock ?? 1)
  const [later, setLater] = useState(!!reward?.dropsAt && isComing(reward))
  const [dropAt, setDropAt] = useState(() => localInput(reward?.dropsAt && isComing(reward) ? new Date(reward.dropsAt) : new Date(Date.now() + 86_400_000)))
  const [count, setCount] = useState(reward?.limit?.count ?? 1)
  const [period, setPeriod] = useState<RewardLimit['period']>(reward?.limit?.period ?? 'week')
  const valid = !!title.trim() && isSingleEmoji(emoji) && cost > 0

  const save = async (extra: Partial<Reward> = {}) => {
    const body: Partial<Reward> = { title: title.trim(), emoji, cost, memberIds, needsApproval, holiday, stock: stocked ? Math.max(0, stock) : null, dropsAt: later && dropAt ? new Date(dropAt).toISOString() : null, limit: limited ? { count: Math.min(20, Math.max(1, count)), period } : null, freeMinutes: freeTime ? minutes : null, ...extra }
    try {
      if (reward) await api.updateReward(reward.id, body)
      else await api.createReward(body)
      onSaved()
    } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't save the reward."), true) }
  }
  const del = async () => {
    if (!reward || !await dialog.confirm({ title: t('Delete “{title}”?', { title: reward.title }), body: t('Past requests stay in history. Archiving keeps it out of sight without deleting.'), confirmLabel: t('Delete'), danger: true })) return
    try { await api.deleteReward(reward.id); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't delete the reward."), true) }
  }
  const toggleMember = (id: string) => setMemberIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])

  return (
    <Sheet title={reward ? t('Edit reward') : t('New reward')} onClose={onClose} dirty="auto"
      actions={
        <>
          <button className="btn btn-primary" onClick={() => save()} disabled={!valid}>{reward ? t('Save') : t('Add reward')}</button>
        </>
      }>
      <div className="field">
        <label htmlFor="reward-title">{t('Name')}</label>
        <input id="reward-title" type="text" maxLength={80} value={title} onChange={e => setTitle(e.target.value)} placeholder={t('Movie night pick')} autoComplete="off" autoFocus={!reward} />
      </div>
      <div className="field">
        <label>{t('Emoji')}</label>
        <div className="emoji-swatch-row">
          {REWARD_EMOJI.map(e => (
            <button key={e} className={`emoji-swatch ${emoji === e ? 'active' : ''}`} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>{e}</button>
          ))}
        </div>
        <AnyEmojiField value={emoji} onChange={setEmoji} />
      </div>
      <div className="field">
        <label>{t('Points')}</label>
        <PointsStepper value={cost} min={1} max={10000} step={5} onChange={setCost} label={t('Points it costs')} />
      </div>
      <div className="field">
        <label id="reward-kind-label">{t('Type')}</label>
        {/* A new Free time reward needs no OK by default: the points are the gate. */}
        <Segmented label={t('Type')} value={freeTime ? 'free' : 'item'} onChange={v => { setFreeTime(v === 'free'); if (!reward) setNeedsApproval(v !== 'free') }} options={[{ key: 'item', label: t('A treat') }, { key: 'free', label: t('Free time') }]} />
        {!freeTime && <p className="field-hint">{t('Something you give or do together.')}</p>}
      </div>
      {freeTime && <div className="field">
        <label id="reward-duration-label">{t('How long')}</label>
        <div className="reward-duration" role="group" aria-labelledby="reward-duration-label">
          <div className="chip-row">
            {FREE_MINUTES.map(n => <button type="button" key={n} className={`chip ${!customMinutes && minutes === n ? 'active' : ''}`} aria-pressed={!customMinutes && minutes === n} onClick={() => { setMinutes(n); setCustomMinutes(false) }}>{t('{n} min', { n })}</button>)}
            <button type="button" className={`chip ${customMinutes ? 'active' : ''}`} aria-pressed={customMinutes} aria-expanded={customMinutes} aria-controls="reward-custom-minutes" onClick={() => setCustomMinutes(true)}>{t('Custom')}</button>
          </div>
          {customMinutes && <div id="reward-custom-minutes">
            <PointsStepper value={minutes} min={5} max={240} step={5} onChange={setMinutes} label={t('Minutes of Free time')} unit={t('min')} />
          </div>}
        </div>
        <p className="field-hint">{t('Unlocks apps in routine mode. Kids save the minutes and start them by tapping Use now. Set how late they can last in Settings, under routine mode.')}</p>
      </div>}
      <div className="field">
        <label id="reward-for-label">{t('For')}</label>
        <div className="chip-row" role="group" aria-labelledby="reward-for-label">
          <button className={`chip ${memberIds.length === 0 ? 'active' : ''}`} aria-pressed={memberIds.length === 0} onClick={() => setMemberIds([])}>🌟 {everyoneWord(allMembers)}</button>
          {members.map(m => (
            <button key={m.id} className={`chip ${memberIds.includes(m.id) ? 'active' : ''}`} aria-pressed={memberIds.includes(m.id)} style={{ ['--chip-color' as string]: m.color }} onClick={() => toggleMember(m.id)}><ChipFace m={m} /> {m.name}</button>
          ))}
        </div>
      </div>
      <Switch checked={holiday} onChange={setHoliday} label={t('Holiday shop')}
        hint={shop?.until
          ? t('Shows in its own section, the {title} shop, while the countdown is on (until {date}), and hides the rest of the year.', { title: shop.title, date: formatDate(new Date(`${shop.until}T12:00:00`), { month: 'long', day: 'numeric' }) })
          : t('Shows in its own section only while a holiday countdown is on, and hides the rest of the year.')} />
      <div className="field">
        {/* The same choice as a chore's (which also has Default, following the person). */}
        <label htmlFor="reward-approval">{t("Needs a parent's OK")}</label>
        <Choose hideLabel label={t("Needs a parent's OK")} id="reward-approval" value={needsApproval ? 'yes' : 'no'} onChange={next => setNeedsApproval(next === 'yes')}
          options={[
            { value: 'yes', label: t('Yes') },
            { value: 'no', label: t('No') },
          ]} />
        <p className="field-hint">{t("With Yes, redeeming on a wall screen or kid's device waits for a parent to approve. The points are set aside meanwhile and come back if you say not this time.")}</p>
      </div>
      <div className="field">
        <label id="reward-limit-label">{t('Limit')}</label>
        <Segmented label={t('Limit')} value={limited ? 'on' : 'off'} onChange={v => setLimited(v === 'on')} options={[{ key: 'off', label: t('No limit') }, { key: 'on', label: t('Up to…') }]} />
        {limited && (
          <div className="reward-limit-row">
            {rich(tc('reward-limit', 'Up to {count} {period}'), {
              count: <input aria-label={t('How many')} type="number" inputMode="numeric" min={1} max={20} value={count}
                onChange={e => setCount(Math.min(20, Number(e.target.value.replace(/\D/g, '')) || 0))} onBlur={() => setCount(c => Math.max(1, c))} />,
              period: <Segmented label={t('Per')} value={period} onChange={setPeriod} options={[{ key: 'day', label: tc('reward-limit', 'a day') }, { key: 'week', label: tc('reward-limit', 'a week') }, { key: 'total', label: tc('reward-limit', 'in total') }]} />,
            })}
          </div>
        )}
        <p className="field-hint">{period === 'total' && limited ? t("For each person, for good (a holiday shop reward: each holiday season). Requests you say not this time to don't count.") : t("For each person. Requests you say not this time to don't count.")}</p>
      </div>
      <div className="field">
        <label id="reward-drop-label">{t('In the shop')}</label>
        <Segmented label={t('In the shop')} value={later ? 'later' : 'now'} onChange={v => setLater(v === 'later')} options={[{ key: 'now', label: t('Now') }, { key: 'later', label: t('Drops later') }]} />
        {later && <input className="reward-drop-at" type="datetime-local" aria-label={t('When it drops')} value={dropAt} onChange={e => setDropAt(e.target.value)} />}
        <p className="field-hint">{later ? t("Until then kids see a surprise with its cost and when it drops, not what it is, and can save for it. When it drops, they get a notification.") : t('Schedule a drop to bring it into the shop at a set time.')}</p>
      </div>
      <div className="field">
        <label id="reward-stock-label">{t('How many')}</label>
        <Segmented label={t('How many')} value={stocked ? 'on' : 'off'} onChange={v => setStocked(v === 'on')} options={[{ key: 'off', label: t('No limit') }, { key: 'on', label: t('This many') }]} />
        {stocked && <PointsStepper value={stock} min={0} max={9999} step={1} onChange={setStock} label={t('How many are left')} unit={t('left')} />}
        <p className="field-hint">{stocked ? t("For the whole family. Each one gotten takes one, and a request waiting for your OK holds one; requests you say not this time to put it back. At 0 it shows All gone until you add more.") : t('Set a number for things you only have so many of, like gifts you bought.')}</p>
      </div>
      {reward && (
        <div className="sheet-danger-zone">
          <button className="link-btn" onClick={() => save({ active: !reward.active })} disabled={!valid}>{reward.active ? t('Archive reward') : t('Restore reward')}</button>
          <button className="link-btn link-danger" onClick={del}>{t('Delete reward…')}</button>
        </div>
      )}
    </Sheet>
  )
}
