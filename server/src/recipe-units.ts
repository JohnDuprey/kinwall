// German units in recipes ("2 EL Öl", "1 Prise Salz"). A pure helper, so the web app uses it too
// (web/src/meal-date.ts). Each row: the unit for one, for more, then other ways recipes print it.
const MEASURES = [['EL', 'EL', 'essl', 'esslöffel'], ['TL', 'TL', 'teel', 'teelöffel'], ['g', 'g', 'gr', 'gramm'], ['kg', 'kg', 'kilo', 'kilogramm'], ['dl', 'dl'], ['cl', 'cl']];
// Nouns from here on. A capital "Liter" is the German one; "liter" stays English ("2 liters").
const NOUNS = [['l', 'l', 'liter'], ['ml', 'ml', 'milliliter'], ['Stück', 'Stück', 'stücke', 'stk'], ['Zehe', 'Zehen'], ['Scheibe', 'Scheiben'], ['Stange', 'Stangen'], ['Zweig', 'Zweige'], ['Stiel', 'Stiele'], ['Blatt', 'Blätter'],
  ['Kopf', 'Köpfe'], ['Kugel', 'Kugeln'], ['Würfel', 'Würfel'], ['Tasse', 'Tassen'], ['Becher', 'Becher'], ['Beutel', 'Beutel'], ['Flasche', 'Flaschen']];
// Not scaled with servings, like the English cans, jars, packages, bunches, pinches and handfuls.
const FIXED = [['Dose', 'Dosen'], ['Glas', 'Gläser'], ['Packung', 'Packungen'], ['Päckchen', 'Päckchen'], ['Pck.', 'Pck.', 'pckg'], ['Pkg.', 'Pkg.'], ['Pkt.', 'Pkt.'], ['Bund', 'Bund', 'bd'],
  ['Prise', 'Prisen'], ['Msp.', 'Msp.', 'messerspitze', 'messerspitzen'], ['Handvoll', 'Handvoll'], ['Schuss', 'Schuss'], ['Spritzer', 'Spritzer']];
const key = (word: string) => word.normalize('NFKC').trim().toLowerCase().replace(/\.$/, '');
const UNITS = new Map([MEASURES, NOUNS, FIXED].flatMap((rows) => rows.flatMap(([one, many, ...also]) =>
  [one, many, ...also].map((word) => [key(word), { one, many, scalable: rows !== FIXED, noun: rows !== MEASURES }] as const))));

/** The German unit a word stands for ("Esslöffel", "El", "Prise(n)", "Zehe/n"), if it is one. Nouns need
 * their capital: a lowercase "pkt" or "stk" is another language's. */
export function germanUnit(word: string): { one: string; many: string; scalable: boolean } | undefined {
  const found = UNITS.get(key(word.replace(/(?:\(\p{L}+\)|\/\p{L}+)\.?$/u, '')));
  return found && (!found.noun || /^\s*\p{Lu}/u.test(word)) ? found : undefined;
}
/** A German unit as it reads after an amount ("1 Prise", "2 Prisen", "2 EL"); undefined for any other unit. */
export function germanUnitFor(quantity: number | null, unit: string): string | undefined {
  const found = germanUnit(unit);
  return found && (quantity === null ? unit : quantity > 1 ? found.many : found.one);
}
