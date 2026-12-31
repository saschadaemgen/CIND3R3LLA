/**
 * What a member reads about Claude (CCB-S6-066, D-337). The application's own sentences and no persona
 * text, so that no edited wording can lose them.
 */

import { legalAddress, type LegalPages } from '../legal-pages.js';

const german = (lang: string): boolean => lang.toLowerCase().startsWith('de');

/** Before the first answer in a group, once. Null where there is no privacy page to point at. */
export function claudeNotice(pages: LegalPages, lang: string): string | null {
  const page = legalAddress(pages, 'privacy', lang);
  if (page === '') return null;
  return german(lang)
    ? 'Ein Hinweis an alle hier: Ab jetzt formuliert Claude meine Antworten, ein Sprachmodell der Firma Anthropic. ' +
        'Was ihr zu mir sagt, geht dafür dorthin, ohne euren Namen. Alles andere in dieser Gruppe geht nicht dorthin. ' +
        `Wer das nicht möchte, spricht mich einfach nicht an. Genauer steht es hier: ${page}`
    : 'A note to everybody here: from now on my answers are worded by Claude, a language model of the company Anthropic. ' +
        'What you say to me goes there for that, without your name. Everything else in this group does not. ' +
        `If you do not want that, simply do not talk to me. The details are here: ${page}`;
}

/** Asked about something that stands only in a document that stays here. */
export const stillHere = (lang: string): string =>
  german(lang)
    ? 'Dazu habe ich etwas in meinen Unterlagen, aber es darf diesen Rechner nicht verlassen. Deshalb kann ich es hier nicht nachschlagen.'
    : 'I have something about that in my documents, but it may not leave this machine. So I cannot look it up here.';

/** Is this message of hers one of the lines above? She is not to learn them (D-180). */
export const isClaudeLine = (text: string): boolean =>
  /^(?:Ein Hinweis an alle hier: Ab jetzt formuliert Claude|A note to everybody here: from now on my answers are worded by Claude|Dazu habe ich etwas in meinen Unterlagen, aber es darf|I have something about that in my documents, but it may)/u.test(text.trim());

/** Under the answer to "what happens to my data?", while Claude words her answers. */
export const dataNote = (lang: string): string =>
  german(lang)
    ? 'Was du zu mir sagst, geht außerdem ohne deinen Namen an Claude, ein Sprachmodell der Firma Anthropic, das meine Antworten formuliert.'
    : 'What you say to me also goes, without your name, to Claude, a language model of the company Anthropic that words my answers.';
