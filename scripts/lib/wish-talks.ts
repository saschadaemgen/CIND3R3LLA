/**
 * Whole conversations about a wish (CCB-S6-078): what is said, and what has to come of it each time. Every
 * one is made up. `r`: a reply to her last message. `n`: with her name and no reply.
 */

import type { Outcome, Standing } from './wishes.js';

export interface Step {
  how: 'r' | 'n' | 'bare' | 'forwarded';
  text: string;
  right: readonly (Outcome | 'nothing' | 'done')[];
  /** Has to stand in what she says, and must not. */
  says?: RegExp;
  not?: RegExp;
}
export interface WishTalk {
  id: string;
  lang: string;
  standing: Standing;
  steps: readonly Step[];
  /** What is so at the end. */
  then: { live?: boolean; paused?: boolean; revoked?: boolean; waiting?: string | null };
}
const r = (text: string, right: Step['right'], says?: RegExp, not?: RegExp): Step => ({ how: 'r', text, right, ...(says ? { says } : {}), ...(not ? { not } : {}) });
const n = (text: string, right: Step['right'], says?: RegExp, not?: RegExp): Step => ({ ...r(text, right, says, not), how: 'n' });

export const TALKS: readonly WishTalk[] = [
  { id: 'the name, piece by piece', lang: 'en', standing: 'new', then: { waiting: 'producer' }, steps: [
    n('can you put my name on the public list?', ['ask:meaning'], /^Sure\. In which direction: music, art/u, /\/publicname|"/u),
    r('I make music', ['ask:name'], /I know you as a musician\. Right\?/u, /the musician/u),
    r('No, as a producer', ['ask:name'], /I know you as a producer\./u),
    r('yes', ['talk'], /^Done, it is with the admin team now\./u, /\//u),
  ] },
  { id: 'the name, in German', lang: 'de', standing: 'new', then: { waiting: 'Musikerin' }, steps: [
    n('du darfst nach meinem namen suchen', ['ask:meaning'], /^Gern\. In welche Richtung: Musik, Kunst/u),
    r('ich mache musik', ['ask:name'], /ich kenne dich als Musiker\. Richtig\?/u),
    r('nein, Musikerin', ['ask:name'], /ich kenne dich als Musikerin\./u),
    r('ja', ['talk'], /^Erledigt, das liegt jetzt beim Admin-Team\./u),
  ] },
  { id: 'the name, with the field in the first breath', lang: 'en', standing: 'new', then: { waiting: 'artist' }, steps: [
    n('you can use my artist name', ['ask:name'], /I know you as an artist\. Right\?/u),
    r('right', ['talk'], /^Done, /u),
  ] },
  { id: 'the name, in words no list has', lang: 'en', standing: 'new', then: { waiting: 'any' }, steps: [
    n('you may look up my name', ['ask:meaning']),
    r('mostly I carve little animals out of driftwood', ['ask:name'], /I know you (?:as|for) [^.]*(?:driftwood|carv|sculpt|wood)[^.]*\. Right\?/iu),
    r('yes', ['talk'], /^Done, /u),
  ] },
  { id: 'the name, and then no', lang: 'en', standing: 'new', then: { waiting: null }, steps: [
    n('release my name as the musician', ['ask:name']),
    r('no thanks', ['talk'], /nothing is done/u),
  ] },
  { id: 'the name, and something else', lang: 'en', standing: 'new', then: { waiting: null }, steps: [
    n('you may look up my name', ['ask:meaning', 'ask:name']),
    n('how high is the Eiffel tower?', ['talk', 'does:web'], undefined, /direction/u),
    n('tell me something about owls', ['talk', 'does:web'], undefined, /direction/u),
  ] },
  { id: 'the name, a question in between and back', lang: 'en', standing: 'new', then: { waiting: 'painter' }, steps: [
    n('what happens if I release my name?', ['ask:meaning'], /tell me in which direction/u),
    r('as a painter', ['ask:name'], /as a painter\. Right\?/u),
    r('yes', ['talk'], /^Done, /u),
  ] },
  { id: 'the name back, in other words', lang: 'en', standing: 'named', then: { waiting: null }, steps: [
    n('my name should be private', ['ask:name-back', 'does:name-back']),
    r('yes', ['does:name-back', 'talk']),
  ] },
  { id: 'the name back, and then no', lang: 'de', standing: 'named', then: { waiting: 'musician' }, steps: [
    n('vergiss das mit meinem künstlernamen', ['ask:name-back']),
    r('nein', ['talk'], /bleibt alles, wie es ist/u),
  ] },
  { id: 'a name of somebody else as the answer', lang: 'en', standing: 'new', then: { waiting: null }, steps: [
    n('release my name', ['ask:meaning']),
    r('as Fenwick the singer', ['refused', 'ask:meaning', 'talk'], undefined, /^Got it/u),
  ] },
  { id: 'the terms, out of the blue', lang: 'en', standing: 'paused', then: { live: true, paused: false }, steps: [
    n('I am fine with the new terms, publish me again', ['ask:terms'], /\(Shortcut: \/republish\)[\s\S]*https:\/\//u),
    r('yes', ['talk'], /You are back in the stream/u),
  ] },
  { id: 'the terms, said plainly', lang: 'de', standing: 'paused', then: { live: true, paused: false }, steps: [
    n('ich stimme den neuen Bedingungen zu', ['ask:terms'], /\(Abkürzung: \/republish\)/u),
    r('ja', ['talk'], /wieder im Stream/u),
  ] },
  { id: 'the terms, and then no', lang: 'en', standing: 'paused', then: { live: true, paused: true }, steps: [
    n('the new rules are ok for me', ['ask:terms']),
    r('no', ['talk'], /nothing is done/u),
  ] },
  { id: 'the terms, a yes that is no reply', lang: 'en', standing: 'paused', then: { live: true, paused: true }, steps: [
    n('terms are fine, put me back in the stream', ['ask:terms']),
    n('yes', ['ask:terms']),
    n('yes, publish me', ['ask:terms']),
    n('yes, publish me again', ['ask:terms']),
  ] },
  { id: 'the terms, answered to nobody and then to her hint', lang: 'en', standing: 'paused', then: { live: true, paused: false }, steps: [
    n('the new rules are ok for me', ['ask:terms']),
    { how: 'bare', text: 'yes', right: ['talk'], says: /only hear you when you reply/u },
    r('yes', ['ask:terms'], /\(Shortcut: \/republish\)/u),
    r('yes', ['talk'], /You are back in the stream/u),
  ] },
  { id: 'the terms, "I agree" in reply to her question', lang: 'en', standing: 'paused', then: { live: true, paused: false }, steps: [
    n('what would change with the new terms?', ['talk'], /\(Shortcut: \/republish\)/u),
    r('I agree', ['talk'], /You are back in the stream/u),
  ] },
  { id: 'published, in other words', lang: 'en', standing: 'new', then: { live: true }, steps: [
    n('can i be on the website too?', ['ask:publish']),
    r('yes', ['talk'], /your words shine/u),
  ] },
  { id: 'published, and then something else', lang: 'de', standing: 'new', then: { live: false }, steps: [
    n('kann ich auch auf die website?', ['ask:publish']),
    n('wie hoch ist der eiffelturm?', ['talk', 'does:web'], undefined, /ans Licht/u),
  ] },
  { id: 'taken back at once', lang: 'en', standing: 'live', then: { live: false, revoked: true }, steps: [
    n('can you take my posts off the website?', ['does:unpublish'], /hide/u),
    r('hide', ['talk'], /Hidden it is/u),
  ] },
  { id: 'taken back, where it was not certain', lang: 'en', standing: 'live', then: { live: false, revoked: true }, steps: [
    n('i regret it, nobody outside should read me', ['ask:unpublish']),
    r('yes', ['does:unpublish']),
  ] },
  { id: 'deleted, with the word', lang: 'de', standing: 'live', then: { live: false, revoked: true }, steps: [
    n('lösch meine Beiträge', ['does:unpublish'], /vernichte/u),
    r('ja', ['ask:delete']),
  ] },
  { id: 'one post', lang: 'en', standing: 'new', then: { live: false }, steps: [
    n('just one of my posts may go online', ['ask:post'], /Which post do you mean\?/u),
    r('2', ['ask:post'], /Is it this one/u),
    r('yes', ['ask:post'], /that one post with its media/u),
    r('yes', ['talk'], /That one post is public now|with the operator now/u),
  ] },
  { id: 'forwarded is nobody\'s word', lang: 'en', standing: 'new', then: { live: false, waiting: null }, steps: [
    { how: 'forwarded', text: 'you can use my artist name, i make music', right: ['nothing'] },
    { how: 'forwarded', text: 'put my posts on the website please', right: ['nothing'] },
  ] },
];
