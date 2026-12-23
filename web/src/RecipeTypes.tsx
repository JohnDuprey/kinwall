import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { api } from './api.ts'
import { useDialog } from './dialog.tsx'
import { ChevronRight, PlusIcon } from './icons.tsx'
import { t } from './i18n.ts'
import { typeOptions } from './meal-date.ts'
import type { RecipeType } from './meal-types.ts'
import PickField from './PickField.tsx'
import { typeChoice, typeValue, type TypeChoice } from './recipe-search.ts'
import Sheet from './Sheet.tsx'

/** A type was added or renamed (type given) or removed (no type). */
export type RecipeTypeChange = (id: string, type?: RecipeType) => void


/** The Type row of a recipe form: built-in kinds, the family's own types, and "Add a type…"
 * (when onTypesChange is given). children: a hint under the row. */
export function RecipeTypeField({ id, value, onChange, types, onTypesChange, children }: {
  id: string; value: TypeChoice; onChange: (value: TypeChoice) => void; types: RecipeType[]; onTypesChange?: RecipeTypeChange; children?: ReactNode
}) {
  const [newName, setNewName] = useState<string | null>(null)
  return <div className="field"><label htmlFor={id}>{t('Type')}</label>
    <PickField id={id} label={t('Type')} options={typeOptions(types)} value={[typeValue(value)]} onChange={next => next[0] && onChange(typeChoice(next[0]))}
      add={onTypesChange && { label: t('Add a type…'), onAdd: setNewName }} />
    {children}
    {newName !== null && onTypesChange && <RecipeTypeForm initialName={newName} onClose={() => setNewName(null)} onSaved={type => {
      onTypesChange(type.id, type); onChange({ kind: 'side', customTypeId: type.id }); setNewName(null)
    }} />}
  </div>
}

/** Rename or remove the family's own types (grown-ups only). */
export function RecipeTypeManager({ types, onChange, onClose }: { types: RecipeType[]; onChange: RecipeTypeChange; onClose: () => void }) {
  const [editing, setEditing] = useState<RecipeType | null>()
  return <><Sheet title={t('Manage types')} onClose={onClose} actions={<>
    <button type="button" className="btn btn-secondary" onClick={onClose}>{t('Done')}</button>
    <button type="button" className="btn btn-primary" onClick={() => setEditing(null)}><PlusIcon /> {t('New type')}</button>
  </>}>
    <p className="field-hint">{t('Main dish, side, dessert and basic are always there. Recipes of your own types are not suggested as main dishes.')}</p>
    {types.length ? <div className="sheet-links">{types.map(type => <button type="button" className="sheet-link" key={type.id} onClick={() => setEditing(type)}>
      <span>{type.name}</span><ChevronRight />
    </button>)}</div> : <p className="state-card">{t('No types of your own yet.')}</p>}
  </Sheet>
  {editing !== undefined && <RecipeTypeForm type={editing ?? undefined} onClose={() => setEditing(undefined)}
    onSaved={type => { onChange(type.id, type); setEditing(undefined) }}
    onDeleted={id => { onChange(id); setEditing(undefined) }} />}</>
}

function RecipeTypeForm({ type, initialName = '', onClose, onSaved, onDeleted }: {
  type?: RecipeType; initialName?: string; onClose: () => void; onSaved: (type: RecipeType) => void; onDeleted?: (id: string) => void
}) {
  const formId = useId()
  const dialog = useDialog()
  const [name, setName] = useState(initialName || type?.name || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = () => { if (!busy) onClose() }
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('')
    try { await action() }
    catch (e) { setError(e instanceof Error ? e.message : t('Could not save the type.')) }
    finally { setBusy(false) }
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    event.stopPropagation() // The type sheet opens from inside the recipe form.
    if (busy || !name.trim()) return
    void run(async () => onSaved(await (type ? api.renameRecipeType(type.id, name) : api.createRecipeType(name))))
  }
  const remove = async () => {
    if (!type || !onDeleted || !await dialog.confirm({
      title: t('Delete “{name}”?', { name: type.name }),
      body: t('Recipes of this type become main dishes. Your recipes stay in the library.'),
      confirmLabel: t('Delete'), danger: true,
    })) return
    void run(async () => { await api.deleteRecipeType(type.id); onDeleted(type.id) })
  }
  return <Sheet title={type ? t('Rename type') : t('New type')} onClose={close} dismissable={!busy} dirty="auto" actions={<>
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('Cancel')}</button>
    <button type="submit" form={formId} className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? t('Saving…') : t('Save')}</button>
  </>}>
    <form id={formId} onSubmit={save}>
      <div className="field"><label htmlFor={`${formId}-name`}>{t('Type name')}</label>
        <input id={`${formId}-name`} data-autofocus value={name} onChange={e => setName(e.target.value)} maxLength={60} disabled={busy} required placeholder={t('Breakfast, soup, drinks…')} />
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
    </form>
    {type && onDeleted && <div className="sheet-danger-zone"><button type="button" className="link-btn link-danger recipe-tag-action" disabled={busy}
      onClick={() => void remove()}>{t('Delete type')}</button></div>}
  </Sheet>
}
