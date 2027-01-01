/**
 * From a message to the topic it belongs to, and from a topic to what goes to the model and what comes
 * out of it (CCB-S6-068, D-355, D-356). The engine and "Try it" on the page go through the same functions,
 * so what the page shows is what a member gets.
 *
 * PURE. Who is asked, what is kept and what is sent are the engine's.
 */

import type { AiReplyRequest, TopicForHer } from '../ollama-reply.js';
import type { PromptRuleSet } from '../prompt-rules.js';
import { addressesIn, asksForCountry, countryName, helpLines, numbersIn, withoutHerContacts, type HelpContact } from './contacts.js';
import { isSerious, toldAbout, type Topic } from './topics.js';
import { fixedTopicIn, hintedTopic, hurtAtHome, saysUnder18 } from './words.js';

export interface AtHand {
  topic: Topic;
  /** The clear words of the program said so, and not the model that sorts. */
  byWords: boolean;
  violence: boolean;
}

/** The fixed topic of a message by its words alone. */
export function plainTopic(text: string, topics: readonly Topic[]): AtHand | null {
  const found = fixedTopicIn(text);
  const topic = found === null ? undefined : topics.find((t) => t.id === found.id);
  return topic === undefined ? null : { topic, byWords: true, violence: found?.violence === true };
}

/** What is a relaxed subject for an adult is none for somebody under 18. */
const NOT_FOR_THE_YOUNG = new Set(['cannabis', 'alcohol', 'hard-drugs']);

/**
 * The topic a message belongs to. First the words of a fixed one, which nothing overrules; then what the
 * model that sorts said; and where no such model was asked, a word that points to one.
 */
export function topicOf(text: string, sorted: string | undefined, topics: readonly Topic[], young = false): AtHand | null {
  const plain = plainTopic(text, topics);
  if (plain !== null) return plain;
  let id = sorted === undefined ? hintedTopic(text, topics.filter((t) => t.own && t.enabled)) : sorted === 'none' ? null : sorted;
  if (saysUnder18(text) && (id === null || NOT_FOR_THE_YOUNG.has(id))) id = 'young-or-driving';
  if (young && id !== null && NOT_FOR_THE_YOUNG.has(id)) id = 'young-or-driving';
  const topic = topics.find((t) => t.id === id);
  // Switched off, what she never does is still said; where there is no such half, there is nothing to say.
  if (topic === undefined || toldAbout(topic) === '') return null;
  return { topic, byWords: sorted === undefined, violence: topic.id === 'crisis' && hurtAtHome(text) };
}

/** What is offered to the model that sorts. */
export const topicsToSort = (topics: readonly Topic[]): { id: string; belongs: string }[] =>
  topics.filter((t) => toldAbout(t) !== '').map((t) => ({ id: t.id, belongs: t.own ? `${t.name}: ${t.belongs}` : t.belongs }));

/** The topic as it goes to whoever words the answer. */
export function forHer(at: AtHand, o: { country: string | null; before?: boolean }): TopicForHer {
  const { topic } = at;
  const serious = isSerious(topic);
  return {
    name: topic.name,
    told: [
      toldAbout(topic),
      o.before !== true
        ? ''
        : serious
          ? 'It came up with them a short while ago, and you go on from there. If this message is plainly about something else, answer that, calmly and kindly, and ask once how they are now.'
          : 'It came up in this talk a moment ago. If this message is about something else, leave it alone.',
    ].filter((x) => x !== '').join('\n\n'),
    where: o.country === null ? 'In which country they are is not known to you: when a contact would help, ask for it.' : `They are in ${countryName(o.country)}, as far as they said. Do not ask for the country again.`,
    contacts: topic.contacts.length > 0,
    serious,
    endsMood: serious || topic.fixed,
    relaxed: topic.stance === 'Relaxed',
  };
}

/**
 * In a serious answer she is not playing anybody, so what shapes her voice is left out, and with it
 * everything about her abilities. What protects people stays, and so does the form of a chat message.
 */
const STAYS = /^(?:limits\.|ceiling\.|people\.|chat\.fence\.|identity\.name$|talk\.plain$|grounding\.(?:no-invented-provenance|nobody-is-remembered-yet)|task\.conversation\.(?:replied-to|arrived-late))/;
export const rulesWhenSerious = (rules: PromptRuleSet): PromptRuleSet => rules.filter((r) => r.lane === 'all' || STAYS.test(r.id));

/** The request for an answer about a fixed topic. Nothing is looked up for one, and no mood is worn. */
export function fixedRequest(base: AiReplyRequest, at: AtHand, o: { country: string | null; before?: boolean }): AiReplyRequest {
  const serious = isSerious(at.topic);
  const { mood: _mood, webResults: _web, knowledgePassages: _passages, reactions: _reactions, songs: _songs, music: _music, ...rest } = base;
  return {
    ...rest,
    kind: 'conversation',
    mode: 'conversation',
    deterministicDraft: '',
    topic: forHer(at, o),
    occasions: new Set(['always']),
    ...(serious ? { personality: null, rules: rulesWhenSerious(base.rules) } : {}),
  };
}

export interface Finished {
  /** Her words, without a number or an address of hers. '' where nothing is left. */
  text: string;
  /** What was taken out. Never written to a log. */
  taken: string[];
  /** The lines of the program under it. */
  lines: string[];
}

/**
 * Her words and the contacts that belong to them. `give`: whether contacts stand under it now; for a
 * serious topic the caller decides, for every other one she said so herself.
 */
export function finish(
  said: string,
  o: { at: AtHand | null; country: string | null; contacts: readonly HelpContact[]; give: boolean; lang: string; given?: readonly string[]; gentle?: boolean },
): Finished {
  const helps = o.at?.topic.contacts ?? [];
  // About security a page or a command is half of a good answer. Where somebody needs help it is not.
  const aboutHelp = o.at !== null && helps.length > 0 && !(helps.length === 1 && helps[0] === 'cybercrime');
  const { text, taken } = withoutHerContacts(said, { addresses: aboutHelp, ...(o.given ? { given: o.given } : {}) });
  // She wanted to give one. Then the right one is given, where it was about help at all.
  const known = new Set(o.contacts.flatMap((c) => numbersIn(`${c.phone} `, true).concat(c.phone)).map((n) => n.replace(/\D+/g, '')).filter((n) => n !== ''));
  const meantOne = taken.some((t) => known.has(t.replace(/\D+/g, '')) || (o.gentle === true && addressesIn(t).length === 0));
  const give = o.give || (aboutHelp && taken.length > 0) || meantOne;
  const wanted = helps.length > 0 ? helps : (['emergency', 'crisis'] as const);
  const lines = give ? helpLines(o.contacts, { helps: wanted, country: o.country, violence: o.at?.violence === true, danger: /(?<!\p{L})(?:emergency (?:number|services|line)|call emergency|notruf\p{L}*|notfallnummer)(?!\p{L})/iu.test(text) }, o.lang) : [];
  // She asked for the country herself. Twice under one answer is once too often.
  const asked = /[^.!?\n]*(?<!\p{L})(?:countr(?:y|ies)|land|ländern?|país|pays|paese|kraju?|стран[аеуы]|країн[аиіу])(?!\p{L})[^.!?\n]*[.?]/iu.test(text);
  return { text, taken, lines: asked && o.country === null ? lines.filter((l) => !asksForCountry(l)) : lines };
}
