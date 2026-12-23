// Question of the day and family trivia (routes/questions.ts): the built-in questions and the pure
// picking. Kind, open questions any age can answer; no right or wrong except in trivia, and trivia
// keeps no score. Trivia is built only from what Newscast already shows (finished books, dinners
// cooked), never health, check-ins, journals, insights or points.
import { msg } from './i18n.ts';

export type BankQuestion = { text: string; choices?: string[] };

export const BANK: BankQuestion[] = [
  { text: msg('What made you laugh today?') },
  { text: msg('What was the best part of your day?') },
  { text: msg('If you could have any animal as a pet, what would it be?') },
  { text: msg('What is something kind someone did for you this week?') },
  { text: msg('If you could visit anywhere in the world, where would you go?') },
  { text: msg('What would you cook if you were the chef tonight?') },
  { text: msg('What is your favorite thing to do outside?') },
  { text: msg('If you had a superpower, what would it be?') },
  { text: msg('What song makes you want to dance?') },
  { text: msg('What is one thing you want to learn this year?') },
  { text: msg('What is the best book you have read lately?') },
  { text: msg('What would you name a new family pet?') },
  { text: msg('What is something you are proud of?') },
  { text: msg('What should our family do this weekend?') },
  { text: msg('What is your favorite family memory?') },
  { text: msg('If you could invent a new holiday, what would we celebrate?') },
  { text: msg('What is one thing that always makes you feel better?') },
  { text: msg('Who is someone you would like to thank, and why?') },
  { text: msg('What would your perfect day look like?') },
  { text: msg('What is the funniest thing that happened this week?') },
  { text: msg('Would you rather be a dolphin or an eagle?'), choices: [msg('🐬 A dolphin'), msg('🦅 An eagle')] },
  { text: msg('Would you rather live in a treehouse or a castle?'), choices: [msg('🌳 A treehouse'), msg('🏰 A castle')] },
  { text: msg('Would you rather explore space or the deep sea?'), choices: [msg('🚀 Space'), msg('🌊 The deep sea')] },
  { text: msg('Pancakes or waffles?'), choices: [msg('🥞 Pancakes'), msg('🧇 Waffles')] },
  { text: msg('Would you rather be able to fly or be invisible?'), choices: [msg('🕊️ Fly'), msg('👻 Be invisible')] },
  { text: msg('Beach day or snow day?'), choices: [msg('🏖️ Beach day'), msg('⛄ Snow day')] },
  { text: msg('Would you rather talk to animals or speak every language?'), choices: [msg('🐾 Talk to animals'), msg('🗣️ Every language')] },
  { text: msg('Morning person or night owl?'), choices: [msg('🌅 Morning person'), msg('🦉 Night owl')] },
  { text: msg('Would you rather have a robot helper or a dragon friend?'), choices: [msg('🤖 A robot helper'), msg('🐉 A dragon friend')] },
  { text: msg('Cats or dogs?'), choices: [msg('🐈 Cats'), msg('🐕 Dogs')] },
];

/** A stable number for a day, so every screen shows the same question all day. */
export function dayHash(date: string): number {
  let h = 2166136261;
  for (const ch of date) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

export type TriviaData = {
  books: { memberId: string; title: string }[]; // finished in the last 30 days, by people Newscast features
  dinners: { date: string; title: string }[]; // cooked at home in the last 7 days, before today
  people: string[]; // who can be a choice: people Newscast features, never pets or helpers
};

export type Trivia =
  | { kind: 'book'; title: string; choices: string[]; answer: number } // choices: member ids
  | { kind: 'dinner'; date: string; choices: string[]; answer: number }; // choices: dinner names

/** Today's trivia question, or null when there's nothing to ask about. Up to 3 choices, the right
 *  one in a place that changes from day to day. */
export function buildTrivia(today: string, d: TriviaData): Trivia | null {
  const h = dayHash(today);
  const options: Trivia[] = [];
  const books = d.books.filter((b) => d.people.includes(b.memberId));
  if (books.length && d.people.length >= 2) {
    const b = books[h % books.length];
    const others = d.people.filter((id) => id !== b.memberId);
    const choices = place(b.memberId, rotate(others, h).slice(0, 2), h);
    options.push({ kind: 'book', title: b.title, choices, answer: choices.indexOf(b.memberId) });
  }
  const names = [...new Set(d.dinners.map((x) => x.title))];
  if (d.dinners.length && names.length >= 2) {
    const dn = d.dinners[h % d.dinners.length];
    const choices = place(dn.title, rotate(names.filter((n) => n !== dn.title), h).slice(0, 2), h);
    options.push({ kind: 'dinner', date: dn.date, choices, answer: choices.indexOf(dn.title) });
  }
  return options.length ? options[(h >> 3) % options.length] : null;
}

const rotate = <T>(xs: T[], h: number) => (xs.length ? [...xs.slice(h % xs.length), ...xs.slice(0, h % xs.length)] : xs);
const place = (right: string, others: string[], h: number) => {
  const out = [...others];
  out.splice((h >> 5) % (others.length + 1), 0, right);
  return out;
};
