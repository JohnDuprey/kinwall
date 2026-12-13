// Amounts in recipe steps (the family's "Show amounts in recipe steps" setting): a step's own amounts
// ("⅓ cup soy sauce") scaled to the servings picked, and the amount added after an ingredient's first
// mention when no step gives one ("Heat the oil" -> "Heat the oil 2 tbsp"). Only what it can read with
// confidence changes; everything else stays exactly as written. Pure, so node tests load it.
import { itemKey } from './itemSuggest.ts'
import { formatQuantity, unitFor } from './meal-date.ts'
import type { RecipeStep } from './meal-types.ts'

/** Text as written, or an amount: scaled from the step's own words, or `added` from the ingredient list. */
export type StepPiece = string | { amount: string; added?: boolean }
export interface StepAmounts { text: StepPiece[]; bullets: StepPiece[][] }
export interface AmountIngredient { name: string; quantity: number | null; unit: string | null; scalable: boolean }

const FRACTIONS: Record<string, number> = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 }
const FRAC = Object.keys(FRACTIONS).join('')
// A number on its own: not part of a word, a range ("3–5"), a size ("2-inch"), a temperature or a ratio.
const NUMBER = new RegExp(`(?<![\\p{L}\\p{N}.,/°–—-])(\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?[${FRAC}]?|[${FRAC}])(?![\\p{N}°%/.]\\d?|\\s*[–—-]|\\s*(?:x|×)\\b|\\s*(?:F|degrees?)\\b)`, 'gu')
// Kitchen measures: an amount with one of these is an ingredient's, whatever the words after it.
const MEASURE = /^\s+(cups?|tbsp|tbs|tablespoons?|tsp|teaspoons?|lbs?|pounds?|oz|ounces?|fl\.? ?oz|g|grams?|kg|ml|l|liters?|litres?|quarts?|qt|pints?|pt|cans?|jars?|cloves?|sticks?|pinch(?:es)?|dash(?:es)?|packages?|packets?|bunch(?:es)?|handfuls?|sprigs?|heads?|slices?|ears?|stalks?|blocks?|fillets?|links?)\b\.?/i
// Equipment a measure sizes ("a 2 quart saucepan", "four 12 oz ramekins"): not an amount.
const EQUIPMENT = /^\s*(?:[\p{L}-]+\s+)?(?:pans?|saucepans?|skillets?|pots?|dish(?:es)?|bowls?|ramekins?|casseroles?|ovens?|molds?|moulds?|tins?|trays?|sheets?|containers?|cookers?)\b/iu
// Common little words that tell an English recipe from another language's ("et", "con", "und").
const ENGLISH_WORDS = new Set(['the', 'and', 'with', 'into', 'until', 'of', 'to', 'then', 'for', 'add', 'stir'])
const OTHER_WORDS = new Set(['le', 'la', 'les', 'des', 'du', 'et', 'dans', 'avec', 'puis', 'el', 'los', 'las', 'y', 'con', 'del', 'hasta', 'il', 'di', 'und', 'der', 'die', 'das', 'mit', 'een', 'het', 'en', 'og', 'och'])
// A sentence about each piece ("2 tbsp on each tortilla") gives an amount per piece: it doesn't scale.
const PER_PIECE = /(?<!(?:minutes?|min|seconds?|hours?)\s)\b(?:each|per|apiece)\b(?!\s+(?:side|batch|package))/i
// Words after a name that start the rest of the sentence: the amount goes before them.
const LINKING = new Set(['and', 'or', 'with', 'into', 'in', 'to', 'on', 'onto', 'until', 'for', 'the', 'a', 'an', 'if', 'over', 'then', 'from', 'of', 'at', 'as', 'by', 'before', 'after', 'while', 'so', 'is', 'are', 'off', 'out', 'up', 'down', 'back', 'around', 'under', 'through', 'together', 'evenly', 'separately', 'aside', 'well', 'too', 'just'])
// "half the cilantro", "the rest of the sauce": a share, not the whole amount.
const SHARE = new Set(['half', 'rest', 'remaining', 'some', 'more', 'extra', 'other', 'any', 'all', 'leftover', 'reserved', 'saved'])

const keys = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(itemKey)
function parse(n: string): number {
  const mixed = n.match(/^(\d+)\s+(\d+)\/(\d+)$/)
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3])
  const ratio = n.match(/^(\d+)\/(\d+)$/)
  if (ratio) return Number(ratio[1]) / Number(ratio[2])
  const frac = FRACTIONS[n.at(-1) ?? '']
  return frac === undefined ? Number(n) : Number(n.slice(0, -1) || 0) + frac
}
/** Each word of `text` with where it ends, for finding names. */
const wordsOf = (text: string) => [...text.matchAll(/[\p{L}\p{N}]+/gu)].map(m => ({ key: itemKey(m[0].toLowerCase()), start: m.index!, end: m.index! + m[0].length }))

interface Found { start: number; end: number; amount: string; word?: { start: number; end: number; text: string } }

// Words that count an ingredient ("4 garlic cloves"): the one to make agree with a new count.
const COUNT_WORDS = /^(cloves?|slices?|sprigs?|stalks?|heads?|ears?|wedges?|pieces?|strips?|fillets?|links?|bunch(?:es)?)$/i
/** `word` made to agree with `n`: "1 onion", "2 onions", "½ potato", "3 tomatoes". */
export function agree(word: string, n: number): string {
  if (n > 1) return /s$/i.test(word) ? word : /(ch|sh|x)$/i.test(word) ? `${word}es` : /(potato|tomato)$/i.test(word) ? `${word}es` : /[^aeiou]y$/i.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`
  if (/(ch|sh|x)es$/i.test(word) || /[^aeiou]oes$/i.test(word)) return word.slice(0, -2)
  if (/[^aeiou]ies$/i.test(word)) return `${word.slice(0, -3)}y`
  return /[^su]s$/i.test(word) ? word.slice(0, -1) : word
}
interface Ingredient extends AmountIngredient { words: string[] }

/** The ingredient whose name (or its ending, "soy sauce" for "low-sodium soy sauce") the words start
 * with, allowing up to two words before it ("2 hard-boiled eggs"); for a `bare` count, not linking words
 * ("400 with the garlic" is an oven, not garlic). Returns it and how many words matched. */
function named(after: string[], ingredients: Ingredient[], bare: boolean): { ingredient: Ingredient; used: number; skip: number; size: number } | null {
  for (let skip = 0; skip <= 2 && skip < after.length; skip++) {
    if (bare && skip > 0 && LINKING.has(after[skip - 1])) return null
    // The longest name wins: "beef broth" is the broth, not the ground beef's "beef".
    let best: { ingredient: Ingredient; used: number; skip: number; size: number } | null = null
    for (const ingredient of ingredients) {
      for (let from = 0; from < ingredient.words.length; from++) {
        const tail = ingredient.words.slice(from)
        if (tail.length === 1 && tail[0].length < 3) continue
        if (tail.every((w, i) => after[skip + i] === w) && (!best || tail.length > best.size)) best = { ingredient, used: skip + tail.length, skip, size: tail.length }
      }
      // Or its first word, when it's distinctive and no other ingredient starts with it ("4 guajillo").
      const head = ingredient.words[0]
      if (!best && ingredient.words.length > 1 && head.length >= 4 && after[skip] === head && ingredients.filter(i => i.words[0] === head).length === 1) best = { ingredient, used: skip + 1, skip, size: 0 }
    }
    if (best) return best
  }
  return null
}

/** The amounts one string gives, scaled by `factor`, and the ingredients they're for. */
function amountsIn(text: string, ingredients: Ingredient[], factor: number, english: boolean): { found: Found[]; spans: [number, number][]; given: Set<Ingredient> } {
  const found: Found[] = [], spans: [number, number][] = [], given = new Set<Ingredient>()
  const sentences = [...text.matchAll(/[^.!?]+(?:[.!?](?=\s|$)|$)/g)].map(m => ({ start: m.index!, end: m.index! + m[0].length, perPiece: PER_PIECE.test(m[0]) }))
  // Nothing is added inside a sentence about each piece either: the whole amount would be wrong there.
  for (const s of sentences) if (s.perPiece) spans.push([s.start, s.end])
  for (const m of text.matchAll(NUMBER)) {
    const start = m.index!, numberEnd = start + m[0].length
    if (sentences.find(s => start >= s.start && start < s.end)?.perPiece) continue
    const measure = text.slice(numberEnd).match(MEASURE)
    const end = numberEnd + (measure?.[0].length ?? 0)
    const rest = text.slice(end).split(/[,.;:()!?]/)[0]
    // A bare number after "at" or "to" is a temperature ("Bake at 400", "Preheat the oven to 425").
    if (!measure && /\b(?:at|to)\s+$/i.test(text.slice(0, start))) continue
    const match = named(keys(rest), ingredients, !measure)
    if (!match && EQUIPMENT.test(rest)) continue
    if (!measure && !match) continue // a bare number not followed by an ingredient: a count of something else
    if (match && !match.ingredient.scalable) { given.add(match.ingredient); continue }
    const value = parse(m[1]) * factor
    const unit = measure?.[1]
    const piece: Found = { start, end, amount: unit ? `${formatQuantity(value)} ${unitFor(value, unit)}` : formatQuantity(value) }
    if (match) {
      given.add(match.ingredient)
      const words = wordsOf(text.slice(end))
      spans.push([start, end + (words[match.used - 1]?.end ?? 0)])
      // A bare count: the word it counts follows it ("1 onion", "2 onions"), the word after the name
      // when that's what counts ("4 garlic cloves"), else the name's last word.
      const next = words[match.used], last = words[match.used - 1]
      const counted = !unit && (next && COUNT_WORDS.test(text.slice(end + next.start, end + next.end)) && next.start - last.end <= 1 ? next : last)
      // Not by a first word ("4 guajillo"), nor in another language ("limón", "poireau"): those stay as written.
      if (english && counted && match.size > 0) {
        const original = text.slice(end + counted.start, end + counted.end), changed = agree(original, value)
        if (changed !== original && /^[a-z]+$/.test(original)) piece.word = { start: end + counted.start, end: end + counted.end, text: changed }
      }
      found.push(piece)
    } else { spans.push([start, end]); found.push(piece) }
  }
  return { found, spans, given }
}

/** Where to add an ingredient's amount in `text`: after its first mention outside `spans`, by its whole
 * name, or by its last word when no other ingredient ends in that word. */
function mentions(text: string, ingredients: Ingredient[], spans: [number, number][], skip: Set<Ingredient>): Map<Ingredient, number> {
  const words = wordsOf(text).filter(w => !spans.some(([a, b]) => w.start >= a && w.end <= b))
  const at = new Map<Ingredient, number>()
  const lastCount = new Map<string, number>()
  for (const i of ingredients) { const last = i.words.at(-1); if (last) lastCount.set(last, (lastCount.get(last) ?? 0) + 1) }
  for (const ingredient of ingredients) {
    // An amount that doesn't scale ("1 can", 15 oz) isn't added: it would look like it follows the servings.
    if (skip.has(ingredient) || !ingredient.scalable || ingredient.quantity === null || !ingredient.words.length) continue
    const n = ingredient.words.length, last = ingredient.words.at(-1)!
    for (let i = 0; i < words.length; i++) {
      const whole = ingredient.words.every((w, j) => words[i + j]?.key === w && (j === 0 || words[i + j].start - words[i + j - 1].end <= 2))
      const byLast = !whole && last.length >= 3 && lastCount.get(last) === 1 && words[i].key === last
      if (!whole && !byLast) continue
      const end = words[whole ? i + n - 1 : i].end
      if (text[words[i].start - 1] === '-' || text[end] === '-' || text.slice(words[i].start, end).includes('-')) continue // part of a longer word ("green-onion pieces")
      const before = words.slice(Math.max(0, i - 4), i)
      // A share of it: leave it, and the mentions after it. A number just before ("350 and melt the butter")
      // leaves only this mention.
      if (before.some(w => SHARE.has(w.key) || SHARE.has(w.key + 'e'))) { skip.add(ingredient); break }
      if (before.some(w => /^\d/.test(w.key))) break
      // After a word that goes with the name ("lemon juice", "lime wedges"), not in the middle of it.
      const next = words.find(w => w.start > end)
      const joined = next && text.slice(end, next.start) === ' ' && /^\p{Ll}/u.test(text.slice(next.start, next.end)) && !/(ly|ed|ing)$/.test(text.slice(next.start, next.end)) && !LINKING.has(text.slice(next.start, next.end))
      at.set(ingredient, joined ? next.end : end)
      break
    }
  }
  return at
}

function pieces(written: string, found: Found[], added: { at: number; amount: string }[]): StepPiece[] {
  // A counted word that changed keeps its place: same length isn't needed, positions shift after it.
  let text = written
  for (const f of [...found].filter(f => f.word).sort((a, b) => b.word!.start - a.word!.start)) {
    const shift = f.word!.text.length - (f.word!.end - f.word!.start)
    text = text.slice(0, f.word!.start) + f.word!.text + text.slice(f.word!.end)
    for (const a of added) if (a.at >= f.word!.end) a.at += shift
    for (const g of found) if (g.start >= f.word!.end) { g.start += shift; g.end += shift }
  }
  const marks = [...found.map(f => ({ at: f.start, end: f.end, piece: { amount: f.amount } as StepPiece })), ...added.map(a => ({ at: a.at, end: a.at, piece: { amount: a.amount, added: true } as StepPiece }))].sort((a, b) => a.at - b.at)
  const out: StepPiece[] = []
  let pos = 0
  for (const mark of marks) {
    if (mark.at > pos) out.push(text.slice(pos, mark.at))
    if (typeof mark.piece !== 'string' && mark.piece.added) out.push(' ')
    out.push(mark.piece)
    pos = mark.end
  }
  if (pos < text.length) out.push(text.slice(pos))
  return out
}

/** Every step's text and bullets as pieces, for `factor` = servings picked / the recipe's servings. */
export function stepAmounts(steps: RecipeStep[], list: AmountIngredient[], factor: number): StepAmounts[] {
  const ingredients: Ingredient[] = list.map(i => ({ ...i, words: keys(i.name) }))
  const strings = steps.map(s => [s.text ?? '', ...s.bullets])
  // Words only change to agree with a new count in a recipe written in English.
  const words = strings.flat().flatMap(t => t.toLowerCase().match(/\p{L}+/gu) ?? [])
  const english = words.filter(w => ENGLISH_WORDS.has(w)).length >= words.filter(w => OTHER_WORDS.has(w)).length
  const read = strings.map(group => group.map(text => amountsIn(text, ingredients, factor, english)))
  // An ingredient a step already gives an amount for never gets one added.
  const done = new Set<Ingredient>(read.flat().flatMap(r => [...r.given]))
  return strings.map((group, s) => {
    const out = group.map((text, g) => {
      const { found, spans } = read[s][g]
      const at = mentions(text, ingredients, spans, done)
      const added = [...at].map(([ingredient, pos]) => {
        done.add(ingredient)
        const value = ingredient.quantity! * factor
        const unit = ingredient.unit && ingredient.unit !== 'count' ? unitFor(value, ingredient.unit) : ''
        return { at: pos, amount: [formatQuantity(value), unit].filter(Boolean).join(' ') }
      })
      return pieces(text, found, added)
    })
    return { text: out[0], bullets: out.slice(1) }
  })
}
