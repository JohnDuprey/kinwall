// hasLink (links.ts): question answers, suggested questions and Newscast announcements take no links,
// bare domains included, while ordinary text with dots still goes through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasLink } from '../src/links.ts';

test('hasLink: links and bare domains', () => {
  for (const s of ['https://example.com', 'http://x.y', 'www.example.com', 'example.com', 'Go to EXAMPLE.COM now', 'see example.com/quiz', 'bit.ly/abc', 'shop.example.co.uk', 'kids.org.', 'my-site.io?x=1', 'maya.dev/quiz', 'Example.com', 'site.me/x', 'kids.co.uk', 'Maya.me/quiz', 'Kinwall.app/join', 'SITE.ME/X'])
    assert.equal(hasLink(s), true, s);
});

test('hasLink: ordinary text with dots is fine', () => {
  for (const s of ['3.5', 'Mr.Smith', 'Mr. Smith', 'e.g. pizza', 'i.e. tacos', 'Tacos.Yum', 'St.Louis', 'Pizza!!...', 'U.S.A.', 'v1.2.3', 'Dr.Seuss books', 'a.m.', 'The end.Then more', 'comma,separated', 'node.js',
    // A full stop with no space, then a word that is also a web ending: a sentence, not a link.
    'Fun.Me too', 'Sí.Me gusta', 'Si.Me gusta', 'Pizza.De nada', 'fun.me too', 'Ok.Co-op night', 'Yes.Ai is fun', 'Done.Shop later', 'Bye.Tv off', 'maya.dev'])
    assert.equal(hasLink(s), false, s);
});
