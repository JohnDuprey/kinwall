// Places that take no links (a question of the day's answers and suggested questions, Newscast
// announcements): an address with its scheme or www., or a bare domain such as example.com.
// ponytail: a bare domain is a word, a dot and a common ending; rarer endings get through, so add
// them here when one turns up. Words with a dot ("Mr.Smith", "3.5", "e.g.") aren't links.
const LINK = /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|edu|gov|io|co|uk|ca|de|info|biz|app|dev|me|tv|ly|gg|xyz|ai|link|site|online|shop)(?![a-z0-9-])/i;

export const hasLink = (text: string) => LINK.test(text);
