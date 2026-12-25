import { useEffect, useId, useRef, useState } from 'react'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { RecipeTagField, type RecipeTagChange } from './RecipeTags.tsx'
import { httpsHref, importSources, previewIngredients, recipeTime, servingsLabel, urlHost } from './meal-date.ts'
import { IngredientList, StepCards } from './RecipeSheet.tsx'
import { safeImageSrc } from './photos.ts'
import type { Recipe, RecipePreview, RecipePreviewResult, RecipeTag, RecipeType } from './meal-types.ts'
import { RecipeTypeField, type RecipeTypeChange } from './RecipeTypes.tsx'
import type { TypeChoice } from './recipe-search.ts'
import { t } from './i18n.ts'

const previewType = (r: RecipePreview): TypeChoice => ({ kind: r.kind ?? 'meal', customTypeId: r.customTypeId ?? null })
const sameType = (a: TypeChoice, b: TypeChoice) => a.kind === b.kind && a.customTypeId === b.customTypeId

/** Import a recipe from a web page (or pasted text): read it, check it, then save. `url` comes
 * from a shared link (#/recipes/import?url=…) and is read right away. Only a parent's device can
 * add recipes; anyone else gets a note. */
export default function RecipeImportSheet({ url: initialUrl = '', admin, library, tagCatalog, onTagChanged, typeCatalog = [], onTypeChanged, onClose, onSaved }: {
  url?: string; admin: boolean; library: Recipe[]; tagCatalog?: RecipeTag[]; onTagChanged: RecipeTagChange; typeCatalog?: RecipeType[]; onTypeChanged?: RecipeTypeChange; onClose: () => void; onSaved: (recipe: Recipe) => void
}) {
  const { toast } = useApp()
  const id = useId()
  const [mode, setMode] = useState<'url' | 'text'>('url')
  const [url, setUrl] = useState(initialUrl)
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<RecipePreviewResult | null>(null)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<TypeChoice>({ kind: 'meal', customTypeId: null })
  const [servings, setServings] = useState(4)
  const [tagIds, setTagIds] = useState<string[]>()
  const link = /^https?:\/\//i.test(url.trim()) ? url.trim() : undefined
  // A shared link is read straight away (see the effect below), so the sheet opens busy.
  const [busy, setBusy] = useState(admin && !!link)
  const [error, setError] = useState('')
  // The details to save it with (name, type, tags, servings) start folded: the defaults are fine to save as is.
  const [details, setDetails] = useState(false)
  // Saving without a name: Edit details opens and the name field gets focus, with its own error.
  const [nameMissing, setNameMissing] = useState(0)
  const nameRef = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)
  const failed = (e: unknown) => setError(e instanceof Error ? e.message : t('Something went wrong.'))
  const show = (result: RecipePreviewResult) => { setPreview(result); setTagIds(undefined); setName(result.recipe.name); setKind(previewType(result.recipe)); setServings(result.recipe.servings ?? 4) }
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('')
    try { await action() } catch (e) { failed(e) } finally { setBusy(false) }
  }
  const read = (how: () => Promise<RecipePreviewResult>) => run(async () => show(await how()))
  const getRecipe = () => { if (link) void read(() => api.previewRecipeUrl(link)); else setError(t('Paste a link that starts with https://')) }
  useEffect(() => {
    if (admin && link) api.previewRecipeUrl(link).then(show, failed).finally(() => setBusy(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- only the link the sheet opened with

  // asNew: keep the recipe this page's address already belongs to and add another one.
  const save = (asNew = false) => {
    if (!name.trim()) { setDetails(true); setError(''); setNameMissing(n => n + 1); return }
    return run(async () => {
      const r = preview!.recipe
      // Updating a recipe already imported from this page keeps its type unless the person changed it here.
      const keepsKind = !!preview!.updates && !asNew && sameType(kind, previewType(r))
      const common = { tagIds, name: name.trim(), description: r.description, prepMinutes: r.prepMinutes, totalMinutes: r.totalMinutes, steps: r.steps,
        ...(!keepsKind && kind), ...(r.makes !== undefined && { makes: r.makes }) }
      // From a page: keyed by its address, so importing it again updates this recipe.
      const saved = r.sourceUrl && !asNew
        ? await api.getRecipe((await api.importRecipe({ ...common, source: 'web', externalId: r.sourceUrl, sourceUrl: r.sourceUrl, ...(r.imageUrl && { imageUrl: r.imageUrl }), servings, ingredients: r.ingredients.map(i => i.qualifier !== undefined ? i : i.text) })).recipeId)
        : await api.createRecipe({ ...common, instructions: null, preparationNotes: null, sourceUrl: r.sourceUrl, ...(r.imageUrl && { imageUrl: r.imageUrl }), defaultServings: servings, archived: false,
          ingredients: r.ingredients.map(({ name, quantity, unit, qualifier, preparation, category }, sort) => ({ name, quantity, unit, preparation: preparation ?? null, qualifier: qualifier ?? null, category: category ?? null, sort })) })
      toast(preview!.updates && !asNew ? t('Updated: {name}', { name: saved.name }) : t('Saved: {name}', { name: saved.name })); onSaved(saved)
    })
  }
  // After the details open (this render), so the field exists to focus.
  useEffect(() => { if (nameMissing) nameRef.current?.focus() }, [nameMissing])
  // The error line sits after a long recipe, and Save is pinned to the bottom: bring it into view
  // wherever the person had scrolled to (role="alert" announces it either way). A jump, not a smooth
  // scroll: an error should be seen at once.
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'center' }) }, [error])

  // A kid's or wall device can't add it, but can still read the page it came from.
  const pageHref = httpsHref(initialUrl.trim())
  if (!admin) return <Sheet title={t('Import a recipe')} variant="dialog" onClose={onClose} actions={<>
    {pageHref && <a key="see" className="btn btn-secondary" href={pageHref} target="_blank" rel="noopener noreferrer">{t('See the recipe')}</a>}
    <button key="ok" className="btn btn-primary" onClick={onClose}>{t('OK')}</button>
  </>}>
    <p>{t('Ask a grown-up to import this recipe. Recipes are added from a parent’s phone or computer.')}</p>
    {initialUrl && <p className="field-hint recipe-import-host">{urlHost(initialUrl)}</p>}
  </Sheet>

  const fallback = mode === 'url'
    ? <button type="button" className="link-btn" onClick={() => { setMode('text'); setError('') }}>{t('Paste the recipe text instead')}</button>
    : <button type="button" className="link-btn" onClick={() => { setMode('url'); setError('') }}>{t('Use a link instead')}</button>
  const errorLine = error && <p ref={errorRef} className="field-error" role="alert">{error}</p>

  const r = preview?.recipe
  const updates = preview?.updates
  const initialTags = library.find(recipe => recipe.id === updates?.id)?.tags
  const time = r && recipeTime(r)
  const { from, source } = importSources(link, r?.sourceUrl)
  const photo = preview?.photo && safeImageSrc(preview.photo)
  const ingredients = r && { defaultServings: r.servings ?? 4, ingredients: previewIngredients(r) }
  // One sheet throughout (link or text, then the recipe), so it doesn't slide in again at each stage.
  // Keyed buttons: React must not reuse the Back button as the submit button mid-click (the click
  // would then submit the form and read the recipe again). Opened from a link, there's no form to go
  // back to that the person filled in: Close instead.
  return <Sheet title={r ? r.name || t('Check the recipe') : t('Import a recipe')} className={r ? 'recipe-sheet' : undefined} onClose={onClose} dismissable={!busy} dirty={!!r && (tagIds !== undefined || !sameType(kind, previewType(r)))} actions={r ? <>
    {initialUrl
      ? <button key="close" type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('Close')}</button>
      : <button key="back" type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setPreview(null); setError('') }}>{t('Back')}</button>}
    <button key="save" type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? t('Saving…') : updates ? t('Update my recipe') : t('Save to my Kinwall')}</button>
  </> : <button key="read" className="btn btn-primary" type="submit" form={id} disabled={busy}>{busy ? t('Reading…') : mode === 'url' ? t('Get recipe') : t('Read recipe')}</button>}>
    {r ? <>
      {photo && <img className="recipe-hero" src={photo} alt={r.name} decoding="async" onError={e => { e.currentTarget.hidden = true }} />}
      <p className="recipe-import-status">{updates ? t('Already in your recipes as “{name}”', { name: updates.name }) : t('Not saved yet')}</p>
      {from && <p className="field-hint recipe-import-host">{t('From {address}', { address: from })}</p>}
      {(time || source || r.servings) && <p className="recipe-time">{[time && `⏱ ${time}`, r.servings && servingsLabel(r.servings), source].filter(Boolean).join(' · ')}</p>}
      {r.description && <p>{r.description}</p>}
      {preview.warnings.length > 0 && <ul className="recipe-import-warnings" role="status">{preview.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
      {r.ingredients.length > 0 && <><h3>{t('Ingredients')}</h3><IngredientList recipe={ingredients!} servings={ingredients!.defaultServings} /></>}
      {r.steps.length > 0 && <StepCards recipe={ingredients!} steps={r.steps} servings={ingredients!.defaultServings} />}
      <section className="recipe-import-save" aria-labelledby={`${id}-save`}>
        <h3 id={`${id}-save`}>{updates ? t('Update my recipe') : t('Save to my Kinwall')}</h3>
        {updates && <div className="recipe-import-updates" role="status">
          <p>{t('This updates your recipe “{name}”.', { name: updates.name })}</p>
          <button type="button" className="link-btn" disabled={busy} onClick={() => void save(true)}>{t('Save as a new recipe')}</button>
        </div>}
        <details className="settings-disclosure" open={details || !r.name} onToggle={e => setDetails(e.currentTarget.open)}>
          <summary>{t('Edit details')}</summary>
          <fieldset className="meal-fieldset" disabled={busy}>
            <div className="field"><label htmlFor={`${id}-name`}>{t('Name')}</label><input ref={nameRef} id={`${id}-name`} type="text" required maxLength={200} value={name} onChange={e => { setName(e.target.value); setNameMissing(0) }}
              aria-invalid={nameMissing > 0 && !name.trim() || undefined} aria-describedby={nameMissing && !name.trim() ? `${id}-name-error` : undefined} />
              {nameMissing > 0 && !name.trim() && <p className="field-error" id={`${id}-name-error`} role="alert">{t('Give the recipe a name.')}</p>}</div>
            <RecipeTypeField id={`${id}-kind`} value={kind} onChange={setKind} types={typeCatalog} onTypesChange={onTypeChanged} />
            <RecipeTagField recipe={{ ...r, name, kind: kind.kind, customType: typeCatalog.find(type => type.id === kind.customTypeId), id: updates?.id }} library={library} catalog={tagCatalog} initial={initialTags} value={tagIds ?? initialTags?.map(tag => tag.id) ?? []}
              onChange={setTagIds} onCatalogChange={onTagChanged} />
            <div className="field"><label htmlFor={`${id}-servings`}>{t('Servings')}</label><input id={`${id}-servings`} type="number" min="1" max="10000" step="any" value={servings || ''} onChange={e => setServings(Number(e.target.value))} /></div>
          </fieldset>
        </details>
      </section>
      {errorLine}
    </> : <form id={id} onSubmit={e => { e.preventDefault(); if (mode === 'url') getRecipe(); else if (text.trim()) void read(() => api.previewRecipeText(text, link)); else setError(t('Paste the recipe first.')) }}>
      <fieldset className="meal-fieldset" disabled={busy}>
        {mode === 'url' ? <div className="field">
          <label htmlFor={`${id}-url`}>{t('Recipe link')}</label>
          <input id={`${id}-url`} type="url" inputMode="url" autoComplete="off" placeholder="https://…" maxLength={2000} value={url} onChange={e => setUrl(e.target.value)} />
          <p className="field-hint">{t('Copy the address of a recipe page. Most recipe websites work.')}</p>
        </div> : <div className="field">
          <label htmlFor={`${id}-text`}>{t('Recipe text')}</label>
          <textarea id={`${id}-text`} rows={12} maxLength={100000} value={text} onChange={e => setText(e.target.value)} placeholder={t('Grandma’s pancakes\nServes 4\n\nIngredients\n2 cups flour\n1 1/2 cups milk\n\nDirections\n1. Mix.\n2. Cook on a hot griddle.')} />
          <p className="field-hint">{t('Put the name first, then a line that says “Ingredients” with one ingredient per line, then “Directions” with the steps.')}</p>
        </div>}
      </fieldset>
      {busy && mode === 'url' && <p role="status" className="field-hint">{t('Reading the page…')}</p>}
      {errorLine}
      <p>{fallback}</p>
    </form>}
  </Sheet>
}
