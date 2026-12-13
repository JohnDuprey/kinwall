import type { Member } from './types.ts'
import { ChipFace } from './Face'
import { t } from './i18n.ts'
import { familyOf } from './family.ts'

/** Multi-select toggle chips for assigning a calendar to family members. "Nobody" clears the
 * selection. Reuses the existing `.chip`/`--chip-color` styling (see RemoteCalendarPicker). */
export function MemberPicker({ members, selected, onChange, label = t('Who is this for?'), noneLabel = t('Nobody') }: {
  members: Pick<Member, 'id' | 'name' | 'color' | 'avatar' | 'picture' | 'helper'>[]
  selected: string[]
  onChange: (ids: string[]) => void
  label?: string; noneLabel?: string /* what an empty selection means here, e.g. 'Everyone' */
}) {
  const toggle = (id: string) => {
    onChange(selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id])
  }
  return (
    <div className="field">
      <label>{label}</label>
      <div className="chip-row">
        <button type="button" className={`chip ${selected.length === 0 ? 'active' : ''}`} aria-pressed={selected.length === 0} onClick={() => onChange([])}>{noneLabel}</button>
        {familyOf(members).map(m => (
          <button key={m.id} type="button" className={`chip ${selected.includes(m.id) ? 'active' : ''}`} aria-pressed={selected.includes(m.id)}
            style={{ ['--chip-color' as string]: m.color }} onClick={() => toggle(m.id)}><ChipFace m={m} /> {m.name}</button>
        ))}
      </div>
      <HelperChips members={members} selected={selected} onToggle={toggle} />
    </div>
  )
}

/** Helpers (family.ts) in their own row under the family's chips: nobody picked never includes
 * them, so they're picked by name. Nothing when the family has no helper. */
export function HelperChips({ members, selected, onToggle, disabled }: {
  members: Pick<Member, 'id' | 'name' | 'color' | 'avatar' | 'picture' | 'helper'>[]
  selected: string[]
  onToggle: (id: string) => void
  disabled?: boolean
}) {
  const helpers = members.filter(m => m.helper)
  if (!helpers.length) return null
  return (
    <div className="chip-row helper-chips" role="group" aria-label={t('Helpers')}>
      <span className="field-hint helper-chips-label">{t('Helpers')}</span>
      {helpers.map(m => (
        <button key={m.id} type="button" className={`chip ${selected.includes(m.id) ? 'active' : ''}`} aria-pressed={selected.includes(m.id)} disabled={disabled}
          style={{ ['--chip-color' as string]: m.color }} onClick={() => onToggle(m.id)}><ChipFace m={m} /> {m.name}</button>
      ))}
    </div>
  )
}
