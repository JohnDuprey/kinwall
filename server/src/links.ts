// Places that take no links (a question of the day's answers and suggested questions, Newscast
// announcements): an address with its scheme or www., or a bare domain such as example.com.
// ponytail: a bare domain is a word, a dot and a common ending; rarer endings get through, so add
// them here when one turns up. Words with a dot ("Mr.Smith", "3.5", "e.g.") aren't links.
// Endings that are also everyday words ("Fun.Me too", "Pizza.De nada") count only written in
// lowercase with a path after them (site.me/x): better an odd link through than a kid's answer refused.
const LINK = /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|edu|gov|io|uk|biz|ly|gg|xyz)(?![a-z0-9-])/i;
const WORD_ENDING_LINK = /\b[a-z0-9-]+\.(?:co|ca|de|me|tv|ai|app|dev|info|link|site|online|shop)\//;

export const hasLink = (text: string) => LINK.test(text) || WORD_ENDING_LINK.test(text);
