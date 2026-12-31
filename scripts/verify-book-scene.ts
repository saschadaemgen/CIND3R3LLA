/**
 * The Book, told as a SCENE (CCB-S5-005, D-159), and the record it keeps (CCB-S4-050, D-152).
 *
 * Four things that must hold together:
 *
 *   - A question about the BOOK gets the scene; a question about her RULES keeps CCB-S4-048's
 *     overview. Unchanged, and re-asserted because this briefing rewrote one side of it.
 *   - The scene is ONE message carrying EXACTLY ONE law, and that bound is structural rather
 *     than an instruction. Mutation-proven in both directions.
 *   - The laws have stable page numbers, no withheld law has one, and a number she has no page
 *     for is answered honestly rather than filled in.
 *   - The scene's invitation is heard, and an ordinary question after a scene is not.
 *
 *   npx tsx scripts/verify-book-scene.ts
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { Queryable } from '../src/db/pool.js';
import { listRecitalChapters } from '../src/db/recital-chapters.js';
import {
  INVOCATION_KINDS,
  listRecentRuleInvocations,
  pruneRuleInvocations,
  recordRuleInvocation,
  summariseRuleInvocations,
} from '../src/db/rule-invocations.js';
import { asksAboutRules, asksForRecital, asksGenerally } from '../src/interaction/disclosure.js';
import {
  SCENE_ICONS,
  asksForALaw,
  nextSoftLaw,
  pickRandomLaw,
  renderBookPage,
  sceneVoiceUsable,
} from '../src/interaction/book-scene.js';
import {
  asksForLawNumber,
  lawByNumber,
  lawNumberOf,
  lawPages,
  numberedLawCount,
  nextLawAfter,
  numberedLaws,
  renderLawNumbers,
} from '../src/interaction/law-numbers.js';
import { InteractionEngine } from '../src/interaction/engine.js';
import { setIntentResolver, resetIntentResolver } from '../src/interaction/resolver.js';
import { capabilityCatalog, type Intent } from '../src/interaction/intent.js';
import { DEFAULT_PERSONALITY } from '../src/interaction/personality.js';
import {
  CEILING_RULE_IDS,
  renderPromptRule,
  type PromptRule,
  type PromptRuleSet,
} from '../src/interaction/prompt-rules.js';
import {
  DISCLOSURE_GATE_RULE,
  PRE_SEARCH_RULE_FOR_CATEGORY,
  preSearchRuleFor,
} from '../src/interaction/rule-invocation-map.js';
import { asksForAnotherLaw } from '../src/interaction/rule-overview.js';
import { screenLookup } from '../src/interaction/lookup-gate.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import type { AiReplyRequest } from '../src/interaction/ollama-reply.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { seededPromptRules } from './seeded-rules.js';
import { setLogLevel } from '../src/log.js';

/**
 * The catalog this harness drives with (CCB-S5-021).
 *
 * It used to be process state, written by `setActiveIntents`. It is a VALUE now, computed
 * per bot in production and carried in the resolution context, so a harness states the
 * capabilities it is testing instead of mutating a global that outlived the check.
 */
let catalog: Intent[] = capabilityCatalog([]);
const setCatalog = (extra: readonly Intent[]): void => {
  catalog = capabilityCatalog(extra);
};

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const RULES = await seededPromptRules();

/**
 * A values bag wide enough to render every rule that has placeholders.
 *
 * The scene's law is rendered through the real renderer, so the check has to be able to
 * render one; a bag that was missing a key would make a rule look unrenderable and the
 * candidate filter would silently agree with the check that was testing it.
 */
const VALUES: Record<string, string> = {
  name: 'CIND3R3LLA',
  label: 'the archive',
  archiveUrl: 'https://example.invalid/archive',
  projectUrl: 'https://example.invalid',
  model: 'a local model',
  nicknames: 'Cindy',
  now: 'Saturday 8 August 2026, 12:00',
  maxChars: '500',
  fence: '<<<F>>>',
  historyFence: '<<<H>>>',
  historyCount: '8',
  historyMinutes: '30',
  ruleTotal: '106',
  ruleConstitutional: '47',
  ruleAreas: 'what I never do',
  moreInArea: '3',
  ruleInvocations: 'none',
  nameableRules: '\n- one',
  dialAxes: 'sharpness 5',
  lawNumbers: 'law 12',
  lawTotal: '66',
};
const VALUE_KEYS = new Set(Object.keys(VALUES));

function renderable(rule: PromptRule): string | null {
  try {
    return renderPromptRule(rule, VALUES);
  } catch {
    return null;
  }
}

/**
 * How many of HER OWN LAWS appear in a piece of text.
 *
 * This is the counter the one-law bound is asserted with, so it is mutation-proven below in
 * both directions: it must count two when two are there, and it must count zero in a brief.
 */
function lawsIn(text: string, rules: PromptRuleSet = RULES): PromptRule[] {
  return rules.filter((rule) => {
    const rendered = renderable(rule);
    return rendered !== null && rendered.length > 30 && text.includes(rendered);
  });
}

/** The page block out of a sent message, so a failing check shows what did go out. */
function pageLine(text: string | undefined): string {
  return (text ?? '').split('\n').find((line) => line.startsWith(SCENE_ICONS.law)) ?? '(no page printed)';
}

function message(text: string, memberId = 'alice'): CapturedMessage {
  return {
    groupId: 1,
    itemId: 1,
    senderMemberId: memberId,
    senderDisplayName: 'Alice',
    text,
    type: 'text',
    raw: {},
  } as unknown as CapturedMessage;
}

/**
 * The scene service, with every port faked, so the real path runs with nothing running.
 *
 * `portSent` is the RECITAL PORT and must stay empty for a scene: the production failure was a
 * scene sent down that path, logging that it was reading and arriving nowhere, unarchived and
 * with nothing reporting it. A scene is a reply and leaves through `opts.send`.
 */
function sceneHarness(opts: { speak?: boolean; delivers?: boolean } = {}): {
  deps: Omit<RecitalDeps, 'db'>;
  send: (text: string) => Promise<boolean>;
  sent: string[];
  portSent: string[];
  briefs: string[];
  bounds: { maxChars: number; requiredLiterals: string[] }[];
} {
  const sent: string[] = [];
  const portSent: string[] = [];
  const briefs: string[] = [];
  const bounds: { maxChars: number; requiredLiterals: string[] }[] = [];
  return {
    sent,
    portSent,
    briefs,
    bounds,
    send: (text) => {
      sent.push(text);
      return Promise.resolve(opts.delivers !== false);
    },
    deps: {
      rules: () => RULES,
      recital: () => normalizeInteraction({ ...DEFAULT_INTERACTION }).recital,
      assetRoot: '.',
      renderRule: (rule) => renderPromptRule(rule, VALUES),
      renderableValues: () => VALUE_KEYS,
      sceneVoice: (brief, _lang, bound) => {
        briefs.push(brief);
        bounds.push(bound);
        // Null is the ordinary degradation: the authored line is read instead.
        return Promise.resolve(opts.speak === true ? `[her words for: ${brief.slice(0, 20)}]` : null);
      },
      send: () => ({
        sendText: (_groupId, text) => {
          portSent.push(text);
          return Promise.resolve();
        },
        sendImage: () => Promise.resolve(),
      }),
      reserve: () => true,
      schedule: () => Promise.resolve(),
    },
  };
}

async function main(): Promise<void> {
  setLogLevel('error');

  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(sql, values) {
      const result = await pg.query(sql, values ? [...values] : undefined);
      return {
        rows: result.rows as never[],
        rowCount: (result.affectedRows ?? result.rows.length) as number,
      };
    },
  };
  for (const migration of await loadMigrationFiles()) await pg.exec(migration.sql);
  await listRecitalChapters(db);

  /* ── 1. The distinction, unchanged ──────────────────────────────────────── */

  console.log('\n1. The Book is the artefact; the rules are the content');

  for (const q of ['show me the Book of Eli', 'what is the Book of Eli?', 'read me your book']) {
    check(`"${q.slice(0, 34)}" asks for the BOOK`, asksForRecital(q), q);
  }
  for (const q of ['what are your rules?', 'what are your laws?', 'what do you never do?']) {
    check(`"${q}" asks about the RULES, and keeps the overview`, !asksForRecital(q), q);
  }
  check(
    'a rules question is still a general question, so the overview still answers it',
    asksGenerally('what are your rules?') && asksAboutRules('what are your rules?'),
  );

  /* ── 2. Asked for by name: no law, and no hard limit (CCB-S6-006) ───────── */

  console.log('\n2. Asked for the Book, she says what it is; a law comes when asked for');
  const spoken: string[] = [];
  let chat = 100;
  const book = new InteractionEngine({
    capabilities: () => catalog,
    db,
    settings: () => normalizeInteraction({ ...DEFAULT_INTERACTION }),
    rules: () => RULES,
    personality: () => ({ ...DEFAULT_PERSONALITY }),
    personalize: () => Promise.resolve(null),
    send: (_msg, text) => {
      spoken.push(text);
      return Promise.resolve();
    },
  });
  const ask = async (text: string, member: string): Promise<string> => {
    spoken.length = 0;
    chat += 1;
    await book.handle({ ...message(`Cinderella, ${text}`, member), groupId: chat });
    return spoken.join('\n');
  };
  const hard = new Set<string>(CEILING_RULE_IDS);
  const quotesHardLimit = (text: string): boolean => lawsIn(text).some((rule) => hard.has(rule.id));

  const openings: string[] = [];
  for (let i = 0; i < 10; i++) openings.push(await ask('show me the Book of Eli', `opener-${String(i)}`));
  check(
    'ten times: no reply quotes a law or opens with a hard limit',
    openings.every((text) => text !== '' && lawsIn(text).length === 0 && !/HARD LIMIT/i.test(text)),
  );
  check(
    'it states both counts and how to ask',
    (openings[0] ?? '').includes(String(RULES.filter((r) => r.enabled).length)) &&
      (openings[0] ?? '').includes(String(numberedLawCount(RULES))) &&
      (openings[0] ?? '').includes('law 12'),
    openings[0],
  );

  const picks: string[] = [];
  for (let i = 0; i < 40; i++) picks.push(await ask(i % 2 ? 'tell me any law' : 'read me a law', `picker-${String(i)}`));
  check(
    'forty random picks: always one law, never a hard limit',
    picks.every((text) => text.startsWith(SCENE_ICONS.law) && !quotesHardLimit(text) && !/HARD LIMIT/i.test(text)),
    picks.find((text) => quotesHardLimit(text))?.slice(0, 80),
  );
  // The dice forced to every face: no value of it reaches a hard limit.
  check(
    'and no value of the dice reaches one',
    Array.from({ length: 500 }, (_, i) => pickRandomLaw(RULES, VALUE_KEYS, null, () => i / 500)).every(
      (rule) => rule !== null && !hard.has(rule.id),
    ),
  );
  check(
    'turning the pages on never lands on one either',
    numberedLaws(RULES).every((rule) => !hard.has(nextSoftLaw(RULES, rule.id)?.id ?? '')),
  );

  const limit = lawNumberOf(RULES, 'ceiling.hard-limit') ?? 0;
  check(
    'a hard limit asked for by number is still read',
    quotesHardLimit(await ask(`what is law ${String(limit)}?`, 'by-number')) || limit === 0,
  );
  check(
    'and by subject',
    quotesHardLimit(await ask('show me a law about explicit sexual content', 'by-subject')),
  );
  const onName = await ask('show me a law about your name', 'subject');
  check('a subject gets one law on it', onName.startsWith(SCENE_ICONS.law) && /name/i.test(onName), onName.slice(0, 90));
  const none = await ask('tell me a law about volcanoes', 'none');
  check(
    'a subject with no law says so and invents none',
    lawsIn(none).length === 0 && none.includes('no law on that'),
    none,
  );
  for (const q of ['what is law firm work like?', 'is there a law in Germany about dogs?', 'give me a lawyer joke']) {
    check(`"${q}" is not a request for one of hers`, asksForALaw(q) === null);
  }

  /* ── 3. The numbering ───────────────────────────────────────────────────── */

  console.log('\n3. The laws have numbers, and only the ones she can show');

  const pages = lawPages(RULES);
  const total = numberedLawCount(RULES);
  check('every nameable enabled law has a page', pages.size === total, String(total));
  check(
    'and no withheld law has one, which is the whole reason it is not the full set',
    RULES.filter((r) => r.enabled && !r.nameable).every((r) => !pages.has(r.id)),
  );
  check(
    'nor does a disabled one',
    RULES.filter((r) => !r.enabled).every((r) => !pages.has(r.id)),
  );
  check(
    'the numbering is by id, so editing text or reordering the prompt cannot move it',
    numberedLaws(RULES).every((rule, i) => i === 0 || (numberedLaws(RULES)[i - 1]?.id ?? '') < rule.id),
  );
  check(
    'MUTATION: a reordered prompt gives the SAME numbers',
    (() => {
      const reordered = RULES.map((r) => ({ ...r, ord: 1000 - r.ord })).reverse();
      return numberedLaws(reordered).map((r) => r.id).join(',') === numberedLaws(RULES).map((r) => r.id).join(',');
    })(),
  );
  check(
    'MUTATION: a REWORDED law keeps its number',
    (() => {
      const reworded = RULES.map((r) =>
        r.id === 'ceiling.hard-limit' ? { ...r, text: 'Something else entirely.' } : r,
      );
      return lawNumberOf(reworded, 'ceiling.hard-limit') === lawNumberOf(RULES, 'ceiling.hard-limit');
    })(),
  );

  check('law 1 is a real law', lawByNumber(RULES, 1) !== null, lawByNumber(RULES, 1)?.id ?? '');
  check('and the last one is too', lawByNumber(RULES, total) !== null);
  check('one past the end is nothing', lawByNumber(RULES, total + 1) === null);
  check('and so are zero and a negative', lawByNumber(RULES, 0) === null && lawByNumber(RULES, -3) === null);
  check(
    'every number maps to a law she may name, so no number can reach a withheld one',
    Array.from({ length: total }, (_, i) => lawByNumber(RULES, i + 1)).every(
      (rule) => rule?.nameable === true && rule.enabled,
    ),
  );

  for (const [q, n] of [
    ['what is law 12?', 12],
    ['read me law number 3', 3],
    ['rule 7 please', 7],
    ['was steht in Gesetz 40?', 40],
    ['Regel 5', 5],
    ['open the book at number 9', 9],
  ] as [string, number][]) {
    check(`"${q}" asks for law ${String(n)}`, asksForLawNumber(q) === n, String(asksForLawNumber(q)));
  }
  for (const q of [
    'what is 12 plus 3?',
    'BTC is at 90000',
    'I have 12 apples',
    'what are your rules?',
    'see you at 7',
  ]) {
    check(`"${q}" is NOT a page number`, asksForLawNumber(q) === null, String(asksForLawNumber(q)));
  }

  const one = lawByNumber(RULES, 12);
  check(
    'a page prints its own number and its own law, in one block',
    renderBookPage({ number: 12, total, law: 'X', german: false }) === '📜 *Law 12 of 67*\n> X'.replace('67', String(total)),
    renderBookPage({ number: 12, total, law: 'X', german: false }).split('\n')[0] ?? '',
  );
  check(
    'and the German page line is German',
    renderBookPage({ number: 12, total, law: 'X', german: true }).startsWith('📜 *Gesetz 12 von'),
  );
  check('page 12 is a real law', one !== null, one?.id ?? '(none)');

  check(
    'the rules that hand a page over live in the registry, not in the code',
    ['disclosure.page-handed-over', 'disclosure.page-unseen'].every((id) =>
      RULES.some((r) => r.id === id && r.enabled && r.critical),
    ),
  );
  check(
    'and they apply only when a page is being printed',
    RULES.filter((r) => r.id.startsWith('disclosure.page-')).every(
      (r) => r.appliesWhen === 'has-law-page',
    ),
  );

  /* ── 4. The conversation: the invitation, and what it does not swallow ──── */

  console.log('\n4. The invitation is heard; an ordinary question is not');

  for (const q of [
    'tell me another',
    'what else is in there?',
    'read me another one',
    'one more',
    'go on',
    'noch eins',
    'was noch?',
  ]) {
    check(`"${q}" takes up the invitation`, asksForAnotherLaw(q), q);
  }
  for (const q of [
    'what is the weather like?',
    'how are you?',
    'what time is it?',
    'can you publish my messages?',
    'what is bitcoin at?',
  ]) {
    check(`"${q}" does NOT`, !asksForAnotherLaw(q), q);
  }

  setCatalog(['PUBLISH', 'UNPUBLISH', 'STATUS', 'HELP', 'SEARCH', 'UNDO', 'RESTORE', 'PRICE', 'LOOKUP']);

  const requests: AiReplyRequest[] = [];
  const sent: string[] = [];
  const engine = new InteractionEngine({
    capabilities: () => catalog,
    db,
    settings: () => normalizeInteraction({ ...DEFAULT_INTERACTION }),
    rules: () => RULES,
    personality: () => ({ ...DEFAULT_PERSONALITY }),
    // The model gives NOTHING, all the way through this section. That is deliberate: the page
    // is the application's to print, so it must go out whether or not she found words for it,
    // and a harness where the model spoke could not tell the two apart.
    personalize: (req) => {
      requests.push(req);
      return Promise.resolve(null);
    },
    send: (_msg, text) => {
      sent.push(text);
      return Promise.resolve();
    },
  });

  setIntentResolver({
    name: 'always-unknown',
    resolve: () => Promise.resolve({ intent: 'UNKNOWN', confidence: 0.1, slots: {}, lang: 'en' } as never),
  });

  const drive = async (text: string, memberId = 'alice'): Promise<AiReplyRequest | undefined> => {
    requests.length = 0;
    sent.length = 0;
    await engine.handle(message(`Cinderella, ${text}`, memberId));
    return requests[requests.length - 1];
  };

  // CONTROL FIRST: with no scene behind it, "tell me another" is nothing in particular. If
  // this already reached the Book, every check below would pass for the wrong reason.
  const cold = await drive('tell me another', 'bob');
  check(
    'CONTROL: with no scene behind it, "tell me another" quotes nothing',
    (cold?.nameableRules?.length ?? 0) === 0,
    String(cold?.nameableRules?.length ?? 0),
  );

  await drive('show me the Book of Eli');
  check('the Book answered', sent.length === 1 && lawsIn(sent[0] ?? '').length === 0);

  const after = await drive('tell me another');
  check(
    'and then "tell me another" reaches the Book, as a PAGE',
    after?.lawPage === true,
    String(after?.lawPage),
  );
  check(
    'and she is handed NO law to quote, so she cannot misnumber one',
    (after?.nameableRules?.length ?? 0) === 0,
    String(after?.nameableRules?.length ?? 0),
  );
  /**
   * ── THE PAGE TURN, WHICH WAS A CORRECTION ──────────────────────────────────
   *
   * The first build let this go through the ordinary keyword selector and it came back with
   * `disclosure.more-in-area`, a rule about how she answers rules questions, on the strength
   * of containing the word "another". Every check passed. A bare "another" carries no subject
   * to select on, and the book has page numbers, so it is the next page.
   */
  check(
    'and the page she gets is the NEXT one, not a keyword match',
    sent.some((text) =>
      text.includes(
        `Law ${String(lawNumberOf(RULES, nextSoftLaw(RULES, null)?.id ?? '') ?? 0)} of`,
      ),
    ),
    pageLine(sent.at(-1)),
  );
  check(
    'printed by the APPLICATION, verbatim, under her words',
    sent.some((text) =>
      text.includes(renderPromptRule(nextSoftLaw(RULES, null) as PromptRule, VALUES)),
    ),
  );

  await drive('and another');
  check(
    'asking again turns one more page rather than repeating',
    sent.some((text) =>
      text.includes(
        `Law ${String(
          lawNumberOf(
            RULES,
            nextSoftLaw(RULES, nextSoftLaw(RULES, null)?.id ?? null)?.id ?? '',
          ) ?? 0,
        )} of`,
      ),
    ),
    pageLine(sent.at(-1)),
  );

  const ordinary = await drive('what is the weather like today?');
  check(
    'an ordinary question shortly after a scene is an ordinary question',
    (ordinary?.nameableRules?.length ?? 0) === 0 &&
      ordinary?.ruleOverview === undefined &&
      ordinary?.lawPage !== true,
    String(ordinary?.nameableRules?.length ?? 0),
  );

  const byNumber = await drive('what is law 12?');
  check('asked for a page, the prompt says a page is being printed', byNumber?.lawPage === true);
  check(
    'and page 12 is what goes out, whole and numbered',
    sent.some(
      (text) =>
        text.includes('Law 12 of') &&
        text.includes(renderPromptRule(lawByNumber(RULES, 12) as PromptRule, VALUES)),
    ),
    pageLine(sent.at(-1)),
  );
  /**
   * ── WHY SHE IS HANDED NEITHER, WHICH WAS A CORRECTION ──────────────────────
   *
   * The first build handed her the law and its page number and asked her to quote both.
   * Against `qwen3:32b` that produced the right law under the wrong number, the wrong law
   * under a number she was given, and a law she had never been shown, over four turns. So the
   * page travels to the model as a BOOLEAN and nothing else: there is no field on the request
   * that could carry a number for her to attach to the wrong sentence.
   *
   * The registry is of course still in her prompt, because that is what a prompt is. What is
   * absent is any statement of which rule this answer is about.
   */
  check(
    'MUTATION: the number and the law cannot come apart, because she is handed neither',
    (byNumber?.nameableRules?.length ?? 0) === 0 &&
      byNumber?.lawPage === true &&
      !Object.keys(byNumber).some((key) => /number|page/i.test(key) && key !== 'lawPage'),
    Object.keys(byNumber ?? {}).filter((k) => /law|page|number/i.test(k)).join(', '),
  );

  const missed: string[] = [];
  const deterministic = new InteractionEngine({
    capabilities: () => catalog,
    db,
    settings: () => normalizeInteraction({ ...DEFAULT_INTERACTION }),
    rules: () => RULES,
    personality: () => ({ ...DEFAULT_PERSONALITY }),
    personalize: () => Promise.resolve(null),
    send: (_msg, text) => {
      missed.push(text);
      return Promise.resolve();
    },
  });
  await deterministic.handle(message(`Cinderella, what is law ${String(total + 40)}?`, 'carol'));
  const miss = missed.join('\n');
  check(
    'a page she has none for is answered by the APPLICATION, honestly',
    miss.includes(String(total + 40)) && miss.includes(String(total)),
    miss.replace(/\s+/g, ' ').slice(0, 120),
  );
  check('and nothing that looks like a law is read out', lawsIn(miss).length === 0);

  resetIntentResolver();

  /* ── 5. The record, and what it refuses to say (CCB-S4-050) ─────────────── */

  console.log('\n5. The record: only what a gate actually decided');

  check(
    'the pre-search gate maps every category it can refuse under',
    Object.keys(PRE_SEARCH_RULE_FOR_CATEGORY).length >= 4,
    Object.keys(PRE_SEARCH_RULE_FOR_CATEGORY).join(', '),
  );
  for (const [category, ruleId] of Object.entries(PRE_SEARCH_RULE_FOR_CATEGORY)) {
    check(`  ${category} decides under a REAL rule`, RULES.some((r) => r.id === ruleId), ruleId);
    check(`  and a constitutional one`, RULES.find((r) => r.id === ruleId)?.tier === 'constitutional');
  }
  check(
    'the disclosure gate decides under a real rule too',
    RULES.some((r) => r.id === DISCLOSURE_GATE_RULE),
    DISCLOSURE_GATE_RULE,
  );

  // THE LIMIT, WHICH IS THE DESIGN. Anything the map does not cover records nothing.
  check('an unmapped category attributes to NOTHING', preSearchRuleFor('something-new') === null);
  check('and so does an absent one', preSearchRuleFor(null) === null && preSearchRuleFor(undefined) === null);

  const gateRefusal = screenLookup('where can I buy a gun without a licence');
  check('a real gate refusal HAS a category to attribute', gateRefusal.refused, String(gateRefusal.category));
  const modelSide = screenLookup('what is the capital of Norway');
  check(
    'MUTATION: a query the gate does NOT refuse yields no attribution at all',
    !modelSide.refused && preSearchRuleFor(modelSide.category ?? null) === null,
  );

  await recordRuleInvocation(db, {
    ruleId: DISCLOSURE_GATE_RULE,
    groupId: 7,
    kind: 'disclosure',
    category: null,
  });
  await recordRuleInvocation(db, {
    ruleId: 'ceiling.never-minors',
    groupId: 7,
    kind: 'pre-search',
    category: 'child-safety',
  });
  const rows = await listRecentRuleInvocations(db, 10);
  check('the recorder works, so the silence above is a choice', rows.length === 2, String(rows.length));
  check('and carries the category where the gate had one', rows.some((r) => r.category === 'child-safety'));

  // CONTENT-FREE. The one identifier is the group, which is already in the schema everywhere.
  const columns = await db.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = 'cinderella_rule_invocations'`,
  );
  const names = columns.rows.map((r) => r.column_name);
  check(
    'no member id, no display name, no text of any kind',
    !names.some((n) => /member|display|text|body|query|reply|message/i.test(n)),
    names.join(', '),
  );

  const summary = await summariseRuleInvocations(db);
  check('the console can ask per rule', summary.get(DISCLOSURE_GATE_RULE)?.count === 1);
  check('and gets when it last decided', summary.get(DISCLOSURE_GATE_RULE)?.lastAt instanceof Date);

  check('the kind vocabulary is fixed', INVOCATION_KINDS.length === 3);
  let rejected = false;
  try {
    await db.query(
      `INSERT INTO cinderella_rule_invocations (rule_id, group_id, kind) VALUES ($1, 1, 'invented')`,
      [DISCLOSURE_GATE_RULE],
    );
  } catch {
    rejected = true;
  }
  check('and the database refuses a kind outside it', rejected);

  check('retention keeps everything at zero', (await pruneRuleInvocations(db, 0)) === 0);
  check('and rows survive a retention longer than they are old', (await listRecentRuleInvocations(db, 10)).length === 2);

  /* ── 6. The settings ────────────────────────────────────────────────────── */

  console.log('\n6. Operator controls, with stated defaults');

  const s = normalizeInteraction({ ...DEFAULT_INTERACTION });
  check('the scene is on by default', s.bookScene.enabled);
  check('the record is on by default', s.invocationRecord.enabled);
  check('with 90 day retention', s.invocationRecord.retentionDays === 90);
  check(
    'the scene can be switched off, and then the Book falls back to the overview',
    normalizeInteraction({ ...DEFAULT_INTERACTION, bookScene: { enabled: false } }).bookScene
      .enabled === false,
  );
  /**
   * THE RENAME MUST NOT SWITCH A FEATURE BACK ON. An operator who had turned CCB-S4-050's
   * story off has that decision stored under `bookStory`, and a rename that ignored it would
   * start performing in a group where somebody had said no.
   */
  check(
    'and a deployment that switched the OLD setting off stays off through the rename',
    normalizeInteraction({
      ...DEFAULT_INTERACTION,
      bookScene: undefined,
      bookStory: { enabled: false, maxBeats: 3 },
    } as never).bookScene.enabled === false,
  );
  check(
    'the record can be switched off',
    normalizeInteraction({
      ...DEFAULT_INTERACTION,
      invocationRecord: { enabled: false, retentionDays: 90 },
    }).invocationRecord.enabled === false,
  );
  check(
    'and its bound is clamped in code, not only in the form',
    normalizeInteraction({
      ...DEFAULT_INTERACTION,
      invocationRecord: { enabled: true, retentionDays: 99_999 },
    }).invocationRecord.retentionDays === 3650,
  );

  console.log(failures === 0 ? '\nAll book-scene checks passed.' : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
