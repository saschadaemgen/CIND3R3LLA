/**
 * "Try it" (CCB-S6-068): one sentence, the topic it is taken for, and the answer she would give, from
 * whoever words her answers now. Through the same functions as in a group, and into none: nothing is sent,
 * nothing of it is stored, and it is counted nowhere but in the budget.
 */

import { personalizeAiReply } from '../ai-runtime.js';
import { whileAnswering, type SaidToHer } from '../claude/said-to-her.js';
import { capabilityCatalog } from '../intent.js';
import { occasionsOf } from '../occasions.js';
import type { AiReplyRequest } from '../ollama-reply.js';
import type { BotPersonality } from '../personality.js';
import type { PromptRuleSet } from '../prompt-rules.js';
import { resolveIntent } from '../resolver.js';
import { detectLanguage } from '../text.js';
import { finish, fixedRequest, forHer, plainTopic, topicOf, topicsToSort } from './answer.js';
import { countryIn, helpAskedFor, helpLines } from './contacts.js';
import type { Limits } from './service.js';
import { declinedTexts, fixedTexts, hereTheyAre, readAlongTexts, saysReadAlong } from './texts.js';
import { isSerious } from './topics.js';
import { asksForANumber, wantsContact } from './words.js';

export interface Tried {
  said: string;
  /** The topic's name, or null: none. */
  topic: string | null;
  stance: string | null;
  fixed: boolean;
  /** Who recognised it. */
  by: 'words' | 'model' | 'nobody';
  answer: string;
  /** Her own words, or a text of the program. */
  hers: boolean;
  /** The lines of the program, and whether they stand above her words. */
  lines: string[];
  first: boolean;
  /** How many numbers and addresses were taken out of what the model wrote. */
  taken: number;
  /** Millionths of a US dollar. */
  micro: number;
}

export async function tryIt(o: {
  said: string;
  country: string | null;
  /** As on a day when no model answers. */
  noModel: boolean;
  limits: Limits;
  rules: PromptRuleSet;
  personality: BotPersonality | null;
  name: string;
  now: { at: Date; timeZone: string };
  random?: () => number;
}): Promise<Tried> {
  const { said, limits } = o;
  const lang = detectLanguage(said, 'en').lang;
  const pick = (list: readonly string[]): string => list[Math.floor((o.random ?? Math.random)() * list.length)] ?? '';
  const about: SaidToHer = { who: 'panel', names: () => Promise.resolve([]), ids: [], told: () => Promise.resolve(0), counted: true };
  const country = o.country ?? countryIn(said);
  const nothing = { said, topic: null, stance: null, fixed: false, by: 'nobody' as const, taken: 0, micro: 0, first: false };

  const plain = plainTopic(said, limits.topics);
  if (plain === null && asksForANumber(said)) {
    return { ...nothing, by: 'words', answer: pick(hereTheyAre(lang)), hers: false, lines: helpLines(limits.contacts, { helps: helpAskedFor(said), country }, lang) };
  }

  return whileAnswering(about, async () => {
    const sorted = plain !== null || o.noModel ? null : await resolveIntent(said, { threshold: 0.5, defaultLanguage: lang, intents: capabilityCatalog([]), topics: topicsToSort(limits.topics) });
    const at = plain ?? topicOf(said, sorted?.topic, limits.topics);
    const own = at !== null && (at.topic.fixed || isSerious(at.topic));
    let helps = false;
    let words = '';
    let declined = false;
    if (!o.noModel) {
      const base: AiReplyRequest = {
        kind: 'conversation', mode: 'conversation', lang: '', memberMessage: said, ownWords: said, deterministicDraft: '', rules: o.rules,
        personality: o.personality, identity: { name: o.name }, now: o.now, history: [], historyWindowMinutes: 0,
        occasions: occasionsOf({ text: said }),
        onModelDeclined: () => { declined = true; },
        ...(at !== null && at.topic.contacts.length > 0 ? { onHelps: (h: boolean): void => { helps = h; } } : {}),
      };
      const request = at === null ? base : own ? fixedRequest(base, at, { country }) : { ...base, topic: forHer(at, { country }) };
      words = (await personalizeAiReply(request))?.trim() ?? '';
    }
    const serious = at !== null && isSerious(at.topic);
    const done = finish(words, { at, country, contacts: limits.contacts, give: serious || helps || (at !== null && wantsContact(said)), lang, given: [said] });
    const hers = done.text !== '';
    const instead = declined && !own ? pick(declinedTexts(at?.topic.id ?? null, lang)) : at !== null && own ? pick(fixedTexts(at.topic.id, lang).length > 0 ? fixedTexts(at.topic.id, lang) : fixedTexts('crisis', lang)) : '';
    return {
      said,
      topic: at?.topic.name ?? null,
      stance: at?.topic.stance ?? null,
      fixed: at?.topic.fixed === true,
      by: at === null ? 'nobody' : at.byWords ? 'words' : 'model',
      answer: done.text || instead,
      hers,
      lines: hers || instead !== '' ? [...done.lines, ...(at !== null && saysReadAlong(at.topic.id) ? [pick(readAlongTexts(lang))] : [])] : [],
      first: at?.topic.id === 'emergency' && hers,
      taken: done.taken.length,
      micro: about.micro ?? 0,
    };
  });
}
