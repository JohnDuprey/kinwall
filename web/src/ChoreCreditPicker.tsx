import { Face } from './Face'
import { t } from './i18n.ts'
import Sheet from './Sheet.tsx'
import type { Member } from './types.ts'

export function ChoreCreditPicker({ chore, members, onPick, onNobody, onClose }: {
  chore: { title: string; emoji: string | null; points: number }
  members: Member[]
  onPick: (memberId: string) => void
  onNobody?: () => void
  onClose: () => void
}) {
  return (
    <Sheet title={t('Who did it?')} onClose={onClose}>
      <p className="settings-row-sub" style={{ margin: '0 0 12px' }}>{chore.emoji} {t('{title} · {n} pts go to whoever you pick.', { title: chore.title, n: chore.points })}</p>
      <div className="who-grid">
        {members.map(member => (
          <button key={member.id} type="button" className="who-btn" onClick={() => onPick(member.id)}>
            <Face m={member} className="who-avatar" aria-hidden="true" />
            {member.name}
          </button>
        ))}
      </div>
      {onNobody && <button type="button" className="btn btn-secondary btn-block" style={{ marginTop: 12 }} onClick={onNobody}>{t('Nobody in particular')}</button>}
    </Sheet>
  )
}
