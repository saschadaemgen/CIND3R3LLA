/**
 * What leaves this machine for Anthropic, and nothing else does (CCB-S6-066, D-335).
 *
 * ONE PLACE BUILDS IT. `connector.ts` sends only what {@link replyRequest}, {@link sortRequest} and
 * {@link testRequest} made: the type cannot be made anywhere else.
 *
 *   GOES      her laws and her character, the message said to her, the part of the talk that was with
 *             her since the group was told, passages of documents that may leave, results of a web search
 *   NEVER     a name of a member (they are "member A"), an id, a picture, a message said to somebody
 *             else, a note on a member, anything about consent, an invitation, a document kept here
 *
 * THE NAMES ARE TAKEN OUT TWICE. First of every text in the request, whatever its field is called, so
 * that one somebody adds later goes through it too; what is exempt is a list (`OURS`). Then once more
 * of the finished text. The first is the one that counts: packed as JSON, a line break before a name is
 * a letter that touches it. Only her own laws and the operator's texts about her are exempt, which are
 * the same for everybody and are where the prompt cache lives.
 */

import { CLAUDE, claudeName, type ClaudeModel } from './catalog.js';
import { hideNames, type Hidden } from './names.js';
import { chatFormFor, type ChatForm } from '../model-traits.js';
import { alwaysAlong } from '../occasions.js';
import { replaceName } from '../public-names.js';
import { withoutRole } from '../who-is-who.js';
import { givesContacts, lawsFor, messagesFor, replyTokenCap, responseSchema, type AiReplyRequest, type NameMeant } from '../ollama-reply.js';
import { promptRulePlaceholders, type PromptRule, type PromptRuleCondition } from '../prompt-rules.js';

export type Effort = 'low' | 'medium' | 'high';

declare const made: unique symbol;
/** A request that may be sent. Made in this file only. */
export interface Outgoing {
  readonly [made]: true;
  readonly model: ClaudeModel;
  readonly body: Readonly<Record<string, unknown>>;
  readonly maxTokens: number;
  /** Bytes of our own instructions, and of everything else. For the highest possible cost. */
  readonly ownBytes: number;
  readonly otherBytes: number;
}

/* ── What never changes from message to message ───────────────────────────── */

/** Facts about the bot. Every other condition is about the message, and goes behind the cache. */
const ABOUT_THE_BOT: ReadonlySet<PromptRuleCondition> = new Set([
  'always', 'has-personality', 'has-no-personality', 'has-character', 'has-personality-no-character', 'has-origin', 'has-no-origin',
  'has-name', 'has-no-name', 'has-label', 'has-archive-url', 'has-project-url', 'has-given-facts-with-origin',
  'has-given-facts-without-origin', 'has-nicknames', 'has-web-search', 'has-abilities', 'goes-by-reply', 'has-voice-examples',
]);
/**
 * An allow-list, because the names are not taken out of this part: a placeholder nobody thought of could
 * hold a member's words. Not `maxChars`: since CCB-S6-070 it depends on the question, and one figure that
 * changes makes the cache worth nothing.
 */
const SAME_FOR_EVERYBODY: ReadonlySet<string> = new Set([
  'name', 'label', 'archiveUrl', 'projectUrl', 'abilities', 'cannot', 'nicknames', 'baseCharacter', 'origin', 'voiceExamples', 'dialAxes',
  'fence', 'historyFence', 'knowledgeFence', 'repliedToFence',
]);

export function staysTheSame(rule: PromptRule): boolean {
  return (
    ABOUT_THE_BOT.has(rule.appliesWhen) &&
    ((rule.goesAlong ?? 'always') === 'always' || alwaysAlong(rule.id)) &&
    promptRulePlaceholders(rule).every((p) => SAME_FOR_EVERYBODY.has(p))
  );
}

/** What holds only while an outside model writes. Contracts of this file, and so not in the Book. */
const contract = (model: ClaudeModel): string =>
  [
    'People are not named to you. They are written as member A, member B and so on, and the application puts their names in afterwards. Write them exactly like that, in every language, and without what stands in brackets behind them: that is their role, and the group itself says it. If somebody asks about it, say that names are not passed on to the model that words your answers.',
    'Never call somebody a letter, a guest or a file, and never say that you keep anything on a person: you do not. Where a name is hidden from you, say plainly that it is the name of somebody in this group.',
    'Of this chat you are given only what was said to you and what you answered. Everything else in it is not shown to you. Asked about it, say so.',
    `Your answers are worded by ${claudeName(model)}, a model made and run by Anthropic on its own computers. If a text about you says that you think on your maker's own hardware, or without a cloud, that was so before and is not so now. Anthropic is a company in the United States and stores the text there; it is processed wherever Anthropic has computers, and in which country that is nobody told you. So never say that you think, run or are processed in the United States. Say it when somebody asks which model you are or where your thinking happens, and otherwise leave it alone.`,
    'You are a program and never say that you are a human.',
    'The field "sure" is false when anything you state as a fact in the reply comes from your own memory and you would not bet on it. It is true for an opinion, for small talk, and for what the application or a source in front of you says.',
  ].join('\n');

/* ── What may go ───────────────────────────────────────────────────────────── */

/**
 * The request without anything that has to stay here. What is judged afterwards is what was sent, so
 * this is done to the request and not to a copy on the way.
 */
export function forOutside(request: AiReplyRequest, toldAt: number): AiReplyRequest {
  const since = (at: number | undefined): boolean => at !== undefined && Number.isFinite(at) && at >= toldAt;
  const to = request.repliedTo;
  const may = to?.withHer === true && since(to.at);
  const passages = request.knowledgePassages;
  const { history: _history, repliedTo: _to, knowledgePassages: _passages, herOpening, ...rest } = request;
  const history = (request.history ?? []).filter((line) => line.withHer === true && since(line.at));
  return {
    ...rest,
    ...(history.length > 0 ? { history } : {}),
    ...(to && may ? { repliedTo: to } : {}),
    herOpening: herOpening && since(herOpening.at) ? herOpening : null,
    // One that may not leave means that whoever chose them did not look. None goes then.
    ...(passages && passages.length > 0 && passages.every((p) => p.mayLeave === true) ? { knowledgePassages: passages } : {}),
  };
}

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

/** What the API refuses in a schema: figures and lengths. They are checked where the answer is read. */
const REFUSED = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'maxItems', 'minLength', 'maxLength']);
export function plainSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(plainSchema);
  if (schema === null || typeof schema !== 'object') return schema;
  return Object.fromEntries(Object.entries(schema).filter(([key]) => !REFUSED.has(key)).map(([key, value]) => [key, plainSchema(value)]));
}

function sealed(o: { model: ClaudeModel; own: string; rest: readonly string[]; schema: unknown; maxTokens: number; body: Record<string, unknown> }): Outgoing {
  return {
    model: o.model,
    body: { model: o.model, max_tokens: o.maxTokens, ...o.body },
    maxTokens: o.maxTokens,
    ownBytes: bytes(o.own) + bytes(JSON.stringify(o.schema ?? '')) + 2000,
    otherBytes: o.rest.reduce((sum, text) => sum + bytes(text), 0) + 200,
  } as unknown as Outgoing;
}

/** How much the model may write with its thinking, which counts as writing. */
const ROOM: Record<Effort, number> = { low: 3000, medium: 6000, high: 12_000 };

const cached = (text: string): Record<string, unknown> => ({ type: 'text', text, cache_control: { type: 'ephemeral' } });

export interface AskedOf {
  model: ClaudeModel;
  effort: Effort;
  names: readonly string[];
  ids: readonly string[];
  /** The other form of the talk, for a comparison of the two. */
  form?: ChatForm | undefined;
}

/** Parts of a request that hold nothing a member wrote, or that never reach the text. Every other one is cleaned. */
const OURS: ReadonlySet<string> = new Set([
  'rules', 'nameableRules', 'personality', 'identity', 'music', 'now', 'occasions', 'capabilities', 'protectedMarkers', 'requiredLiterals',
  'blockedLiterals', 'mode', 'kind', 'lang', 'truth', 'botProfileId', 'maxChars', 'ruleOverview', 'reactions',
  // The operator's page about one topic, and a country.
  'topic',
]);

/* ── A name of the operator's list (CCB-S6-074, D-359) ─────────────────────── */

/**
 * THE WORD IS OPENED, AND NOTHING THAT POINTS AT SOMEBODY HERE. While the names are taken out, an opened
 * word is a sign no name can touch; at the very end the sign becomes the name with its meaning. So it
 * opens only where it was put: in the text of a message that was found to be about the public one. Who
 * wrote a line, a mention, and the words of whoever is replied to go the old way.
 */
const OPEN = '\uE000';
const CLOSE = '\uE001';

class Opened {
  private readonly words: string[] = [];
  private sign(words: string): string {
    const had = this.words.indexOf(words);
    return `${OPEN}${String(had >= 0 ? had : this.words.push(words) - 1)}${CLOSE}`;
  }
  /** In what somebody wrote: with the meaning behind it. */
  inTalk(text: string, means: NameMeant | undefined): string {
    return means === undefined ? text : replaceName(text, means.name, this.sign(`${means.name} (${means.meaning})`));
  }
  /** In what is about the public one anyway: as it is. */
  plain(text: string, means: NameMeant | undefined): string {
    return means === undefined ? text : replaceName(text, means.name, this.sign(means.name));
  }
  /** The last step, when nothing is hidden any more. */
  write(text: string): string {
    return text.replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'gu'), (_found, n: string) => this.words[Number(n)] ?? '');
  }
}

function openedIn(request: AiReplyRequest, opened: Opened): AiReplyRequest {
  const of = request.publicName;
  const to = request.repliedTo;
  return {
    ...request,
    memberMessage: opened.inTalk(request.memberMessage, of),
    ...(request.ownWords === undefined ? {} : { ownWords: opened.inTalk(request.ownWords, of) }),
    ...(of === undefined ? {} : { publicName: { name: opened.plain(of.name, of), meaning: of.meaning, about: opened.plain(of.about, of) } }),
    ...(request.history ? { history: request.history.map((l) => ({ ...l, text: opened.inTalk(l.text, l.means) })) } : {}),
    ...(to ? { repliedTo: { ...to, text: opened.inTalk(to.text, to.means), ...(to.answered === undefined ? {} : { answered: opened.inTalk(to.answered, to.means) }) } } : {}),
    ...(request.webResults && of
      ? { webResults: request.webResults.map((r) => ({ ...r, title: opened.plain(r.title, of), snippet: opened.plain(r.snippet, of) })) }
      : {}),
  };
}

function withoutNames(request: AiReplyRequest, hidden: Hidden): AiReplyRequest {
  const clean = (value: unknown): unknown =>
    typeof value === 'string'
      ? hidden.hide(value)
      : Array.isArray(value)
        ? value.map(clean)
        : value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
          ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]))
          : value;
  return Object.fromEntries(Object.entries(request).map(([key, value]) => [key, OURS.has(key) ? value : clean(value)])) as unknown as AiReplyRequest;
}

/** Nobody types the signs that stand for an opened word. */
const withoutSigns = (request: AiReplyRequest): AiReplyRequest => {
  const clean = (value: unknown): unknown =>
    typeof value === 'string'
      ? value.replace(/[\uE000\uE001]/gu, '')
      : Array.isArray(value)
        ? value.map(clean)
        : value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
          ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]))
          : value;
  return clean({ ...request }) as AiReplyRequest;
};

/** Said only where the search found something in such a document. Most of the time it is a coincidence of words. */
const KEPT_BACK =
  'A document of your operator may hold something near the words of this message, and it is not given to you, because it may not leave their machine. If the member asks about the projects, the software or the documents of your operator and the answer is not in front of you, say that you have something on it which you cannot look up here, and do not guess. In every other case answer as you would without this note and do not mention documents.';

/** Her answer. `request` has been through {@link forOutside}. */
export function replyRequest(given: AiReplyRequest, maxChars: number, of: AskedOf): { outgoing: Outgoing; hidden: Hidden } {
  // Whoever speaks in what is sent is a name as well, also one who wrote for the first time just now.
  const speakers = [...(given.history ?? []).map((l) => withoutRole(l.speaker)), given.repliedTo?.speaker ?? ''].filter((n) => n !== '' && n !== 'You');
  const hidden = hideNames([...of.names, ...speakers], { hers: [given.identity?.name ?? '', given.identity?.label ?? ''], ids: of.ids });
  const opened = new Opened();
  const request = withoutNames(openedIn(withoutSigns(given), opened), hidden);
  const laws = lawsFor(request, maxChars);
  const same = `${laws.filter((l) => staysTheSame(l.rule)).map((l) => l.text).join('\n')}\n${contract(of.model)}`;
  const now = opened.write(hidden.hide([...laws.filter((l) => !staysTheSame(l.rule)).map((l) => l.text), ...(request.documentsKeptBack === true ? [KEPT_BACK] : [])].join('\n')));
  const [, ...talk] = messagesFor(request, '', of.form ?? chatFormFor(of.model));
  const messages = talk.map((m) => ({ role: m.role, content: opened.write(hidden.hide(m.content)) }));
  // A talk begins with somebody else, never with her.
  if (messages[0]?.role === 'assistant') messages.unshift({ role: 'user', content: '(What came before this is not shown.)' });
  const shape = responseSchema(maxChars, (request.webResults?.length ?? 0) > 0, (request.knowledgePassages?.length ?? 0) > 0, request.reactions, (request.songs?.length ?? 0) > 0, givesContacts(request)) as {
    required: string[];
    properties: Record<string, unknown>;
  };
  const schema = plainSchema({ ...shape, required: [...shape.required, 'sure'], properties: { ...shape.properties, sure: { type: 'boolean' } } });
  const maxTokens = replyTokenCap(maxChars) * 2 + ROOM[of.effort];
  return {
    hidden,
    outgoing: sealed({
      model: of.model,
      own: same,
      rest: [now, ...messages.map((m) => m.content)],
      schema,
      maxTokens,
      body: {
        system: [cached(same), ...(now === '' ? [] : [{ type: 'text', text: now }])],
        messages,
        output_config: { effort: of.effort, format: { type: 'json_schema', schema } },
      },
    }),
  };
}

/** What kind of message this is. */
export function sortRequest(question: { system: string; text: string; schema: Record<string, unknown> }, of: AskedOf): { outgoing: Outgoing; hidden: Hidden } {
  const hidden = hideNames(of.names, { ids: of.ids });
  const text = hidden.hide(question.text);
  const schema = plainSchema(question.schema);
  const off = CLAUDE[of.model].thinkingOff;
  return {
    hidden,
    outgoing: sealed({
      model: of.model,
      own: question.system,
      rest: [text],
      schema,
      maxTokens: off ? 400 : ROOM.low,
      body: {
        system: [cached(question.system)],
        messages: [{ role: 'user', content: text }],
        ...(off ? { thinking: { type: 'disabled' } } : {}),
        output_config: { ...(off ? {} : { effort: 'low' }), format: { type: 'json_schema', schema } },
      },
    }),
  };
}

export const TEST_SENTENCE = 'Please say in one short sentence that the connection works.';

/** The button in the panel. Nobody's words are in it. */
export function testRequest(model: ClaudeModel): Outgoing {
  return sealed({
    model,
    own: '',
    rest: [TEST_SENTENCE],
    schema: null,
    maxTokens: 1500,
    body: { messages: [{ role: 'user', content: TEST_SENTENCE }], output_config: { effort: 'low' } },
  });
}
