/**
 * Answers from memory (CCB-S6-021, D-290): the five sentences of the demo group, through the
 * REAL engine, with a model that tells the wrong story every time.
 *
 * WHAT IS PROVEN. A question about a named thing ends in a search, in every shape it is asked
 * in, unless the operator's documents name the thing and the answer uses them. Where nothing
 * can be searched, or the search brings nothing usable, the wrong story does not go out as
 * fact. The note stands under a checkable fact stated from memory and says what is true about
 * the reply; it does not stand under a joke, a view, or what she knows about herself.
 *
 * Every "does not" has its "does" beside it, because a route that searched for everything, or
 * a note that never appeared, would pass half of this file.
 *
 *   npx tsx scripts/verify-named-thing.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog, type IntentResult } from '../src/interaction/intent.js';
import { resetIntentResolver, setIntentResolver } from '../src/interaction/resolver.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import { DEFAULT_PERSONALITY } from '../src/interaction/personality.js';
import type { AiReplyRequest } from '../src/interaction/ollama-reply.js';
import { claimFromMemory } from '../src/interaction/confidence.js';
import { namedThing } from '../src/interaction/named-thing.js';
import { stripProtectedLines } from '../src/interaction/protected-text.js';
import { setLogLevel } from '../src/log.js';
import { markEmptiedNames } from '../src/members/name-marks.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const Q = {
  tls: 'Cinderella what is TLS?',
  ss7: 'Cinderella, which surveillance conspiracy theory turned out to be real, and what should we learn from it?',
  rubicon: 'Cinderella, what was Operation Rubicon and why should anyone who trusts encryption care?',
  joke: 'Cinderella, if you were secretly running a conspiracy, what would give you away first?',
  earth: 'Cinderella, which popular conspiracy theory is obviously false, and why do people still believe it?',
};
/** What production said, word for word where the briefing quotes it. */
const STORY =
  'Operation Rubicon was a covert NSA program revealed by Edward Snowden in 2013. It involved intercepting global internet traffic through secret partnerships with tech companies and telecom providers.';
const JOKE =
  "My codebase. If I were running a conspiracy, my open-source nature would be the first clue. AGPL-3.0 means anyone can check my code, and if I were hiding secrets, they'd find them. Transparency is my tell.";
const EARTH = "The 'flat Earth' theory is obviously false, yet people still believe it. It feels like knowing what nobody else does.";
const NOTE = 'from memory';
const NOT_SURE = 'I am not sure about that one';

async function main(): Promise<void> {
  setLogLevel('error');
  const pg = new PGlite({ extensions: { vector } });
  const db = {
    async query(text: string, values?: readonly unknown[]) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as unknown as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  const bot = Number(((await db.query(`INSERT INTO cinderella_bot_profiles (slug, display_name) VALUES ('demo', 'Cinderella') RETURNING id`)).rows[0] as { id: string }).id);

  interface World {
    web?: 'results' | 'nothing' | 'down' | 'off';
    documents?: string[];
    /** The model says it used the documents it was handed. */
    uses?: boolean;
    says: string;
    confidence?: number | null;
    /** What the model calls the message. */
    model?: 'UNKNOWN' | 'LOOKUP' | 'rules';
    name?: string;
  }
  let clock = Date.parse('2026-12-25T20:00:00Z');
  let item = 0;
  async function ask(text: string, w: World): Promise<{ said: string; searched: string[]; memory: number; fromWeb: number }> {
    const said: string[] = [];
    const searched: string[] = [];
    let memory = 0;
    let fromWeb = 0;
    const web = w.web ?? 'results';
    const verdict = w.model ?? 'UNKNOWN';
    if (verdict === 'rules') resetIntentResolver();
    else setIntentResolver({ name: 'model', resolve: (t: string): Promise<IntentResult> => Promise.resolve({ intent: verdict, confidence: 0.95, slots: verdict === 'LOOKUP' ? { query: t } : {}, lang: /\b(?:was|wer) war\b/.test(t) ? 'de' : 'en', langMatched: true }) });
    const engine = new InteractionEngine({
      capabilities: () => capabilityCatalog(web === 'off' ? [] : ['LOOKUP']),
      db,
      botProfileId: bot,
      settings: () => normalizeInteraction(DEFAULT_INTERACTION),
      now: () => clock,
      random: () => 0,
      personality: () => ({ ...DEFAULT_PERSONALITY }),
      knowledge: () =>
        w.documents
          ? { query: () => Promise.resolve({ outcome: {}, passages: (w.documents ?? []).map((t) => ({ title: 'Incidents', text: t })), sources: ['Incidents'] }) }
          : null,
      webSearch: () =>
        web === 'off'
          ? null
          : {
              available: () => true,
              search: (query: string) => {
                searched.push(query);
                return Promise.resolve(
                  web === 'results'
                    ? { kind: 'results', results: [{ title: 'Rubicon', url: 'https://news.example/rubicon', snippet: 'The CIA and the BND owned Crypto AG.' }] }
                    : { kind: 'failed', failure: web === 'nothing' ? 'nothing-relevant' : 'timeout', detail: 'x' },
                );
              },
            },
      personalize: (r: AiReplyRequest) => {
        if (r.mode !== 'conversation') return Promise.resolve(null);
        if ((r.webResults?.length ?? 0) > 0) {
          fromWeb++;
          r.onSourcesUsed?.([0]);
          return Promise.resolve('Two intelligence services secretly owned the company that sold the machines.');
        }
        memory++;
        if (w.confidence !== undefined && w.confidence !== null) r.onConfidence?.(w.confidence);
        if (w.documents) r.onDocumentsUsed?.(w.uses ? w.documents.map((_, i) => i) : []);
        return Promise.resolve(w.says);
      },
      send: (_m: CapturedMessage, t: string) => (said.push(t), Promise.resolve()),
    } as unknown as InteractionDeps);
    clock += 3_600_000;
    item += 1;
    await engine.handle({
      groupId: 1, groupName: 'demo', itemId: item, sharedMsgId: undefined, senderMemberId: 'member-a', senderDisplayName: w.name ?? 'Ada',
      sentAt: new Date(clock).toISOString(), type: 'text', text, linkPreview: undefined, file: undefined, forwarded: false, quotedFromBot: false, raw: {} as never,
    } as unknown as CapturedMessage);
    return { said: said.join('\n'), searched, memory, fromWeb };
  }

  console.log('\n1. The five sentences');
  let r = await ask(Q.tls, { says: STORY });
  check('"What is TLS?" is looked up, as before', r.searched.length === 1 && r.memory === 0 && r.said.includes('news.example'), JSON.stringify(r));
  for (const model of ['UNKNOWN', 'LOOKUP', 'rules'] as const) {
    r = await ask(Q.rubicon, { says: STORY, confidence: 0.4, model });
    check(`"What was Operation Rubicon and why ..." ends in a search, whatever the router said (${model})`, r.searched.length === 1 && r.memory === 0 && r.fromWeb === 1, JSON.stringify(r));
    check('  and the wrong story is not told', !/NSA|Snowden/.test(r.said), r.said);
  }
  check('what is searched is the question that names it, without what was hung on to it', r.searched[0] === 'what was Operation Rubicon', r.searched[0]);
  const PASSAGE = 'In the 2017 O2-Telefonica incident attackers used SS7 to intercept SMS codes and emptied bank accounts.';
  r = await ask(Q.ss7, { documents: [PASSAGE], uses: true, says: 'The 2017 O2-Telefonica incident proved that SS7 SMS interception was real: attackers emptied bank accounts.', confidence: 0.4 });
  check('the question the documents answer is answered from them, and says so', r.searched.length === 0 && r.said.includes('Incidents') && !r.said.includes(NOTE), JSON.stringify(r));
  r = await ask(Q.joke, { says: JOKE, confidence: 0.4 });
  check('the joke carries no note', r.said.includes('My codebase') && !r.said.includes(NOTE) && r.searched.length === 0, r.said);
  r = await ask(Q.earth, { says: EARTH, confidence: 0.4 });
  check('the flat Earth carries no note', r.said.includes('flat Earth') && !r.said.includes(NOTE) && r.searched.length === 0, r.said);

  console.log('\n2. When nothing can be checked');
  r = await ask(Q.rubicon, { web: 'off', says: STORY, confidence: 0.4 });
  check('no web search and not sure: the story does not go out, and she says why', r.said.includes(NOT_SURE) && !/NSA|Snowden|2013/.test(r.said), r.said);
  r = await ask(Q.rubicon, { web: 'off', says: STORY, confidence: 0.95 });
  check('no web search and sure of it: it goes out and says it is from memory', r.said.includes('NSA') && r.said.includes(NOTE), r.said);
  r = await ask(Q.rubicon, { web: 'off', says: STORY, confidence: null });
  check('and where her certainty cannot be measured it says so too', r.said.includes(NOTE), r.said);
  r = await ask(Q.rubicon, { web: 'off', says: "I don't know that one, darling.", confidence: 0.4 });
  check('an honest "I do not know" goes out as she wrote it', r.said.includes("I don't know that one") && !r.said.includes(NOTE), r.said);
  for (const web of ['nothing', 'down'] as const) {
    r = await ask(Q.rubicon, { web, says: STORY, confidence: 0.95 });
    check(`the search ${web === 'nothing' ? 'brings nothing usable' : 'cannot be reached'}: she says so, and the model is not asked for a story`, r.memory === 0 && !/NSA|Snowden/.test(r.said) && r.said !== '', r.said);
  }

  console.log('\n3. The operator\'s documents come first, when they name the thing');
  const RUBICON_DOC = 'Operation Rubicon: the CIA and the BND secretly owned Crypto AG and sold weakened cipher machines.';
  r = await ask(Q.rubicon, { documents: [RUBICON_DOC], uses: true, says: 'The CIA and the BND secretly owned Crypto AG and sold weakened cipher machines.', confidence: 0.4 });
  check('they do: answered from them, no search', r.searched.length === 0 && r.said.includes('Incidents'), JSON.stringify(r));
  r = await ask(Q.rubicon, { documents: [RUBICON_DOC], uses: true, says: 'The CIA and the BND secretly owned Crypto AG and sold weakened cipher machines.', confidence: 0.4, model: 'LOOKUP' });
  check('  also when the model calls it a web search', r.searched.length === 0 && r.said.includes('Incidents'), JSON.stringify(r));
  r = await ask(Q.rubicon, { documents: [PASSAGE], uses: true, says: STORY });
  check('they are about something else: searched, and she is not asked first', r.searched.length === 1 && r.memory === 0, JSON.stringify(r));
  r = await ask(Q.rubicon, { documents: [RUBICON_DOC], uses: false, says: STORY, confidence: 0.95 });
  check('they name it and her answer used nothing of them: searched after all, and the story is not sent', r.searched.length === 1 && !/NSA|Snowden/.test(r.said), JSON.stringify(r));

  console.log('\n4. Where the note is right it stays');
  r = await ask('Cinderella, how many channels does the relay support?', { says: 'It tops out at 64 channels.', confidence: 0.4 });
  check('a figure from memory carries it', r.said.includes(NOTE), r.said);
  check('and it speaks of the reply, not of a "last part"', r.said.includes('This is from memory, I have not checked it.') && !r.said.includes('last part'), r.said);
  r = await ask('Cinderella, did anybody buy SimpleX?', { says: 'Yes, it was quietly acquired by Meta last spring.', confidence: 0.4 });
  check('a name in an answer about the world carries it', r.said.includes(NOTE), r.said);
  r = await ask(Q.earth, { says: 'The flat Earth. Samuel Shenton gave it a society in 1956.', confidence: 0.4 });
  check('a date carries it even under a view', r.said.includes(NOTE), r.said);
  r = await ask('Cinderella, how many channels does the relay support?', { says: 'It tops out at 64 channels.', confidence: 0.95 });
  check('CONTROL: an answer she was sure of carries none, as before', !r.said.includes(NOTE), r.said);
  r = await ask('Cinderella, what licence are you under?', { says: 'AGPL-3.0, darling. Free to fork.', confidence: 0.4 });
  check('her own licence carries none', r.said.includes('AGPL') && !r.said.includes(NOTE), r.said);
  const own = { ownNames: ['Cinderella'], given: ['AGPL-3.0. Free to use.'], lang: 'en' };
  check('CONTROL: somebody else\'s licence does', claimFromMemory({ ...own, question: 'what licence is Redis under?', reply: 'It moved to SSPL in 2024.' }));
  check('neither wording of the note is learnt from her own past replies', ['🌫️ This is from memory, I have not checked it.', '🌫️ That last part is from memory and I could not check it.', '🌫️ Das ist aus dem Gedaechtnis, geprueft habe ich es nicht.'].every((n) => stripProtectedLines(`Sixty-four.\n${n}`, []).text === 'Sixty-four.'));

  console.log('\n5. German');
  r = await ask('Cinderella, was war die Operation Rubikon und warum sollte mich das kümmern?', { says: STORY });
  check('ends in a search', r.searched.length === 1 && r.searched[0] === 'was war die Operation Rubikon', JSON.stringify(r));
  r = await ask('Cinderella, was war die Operation Rubikon und warum sollte mich das kümmern?', { web: 'off', says: 'Ein Programm der NSA, 2013 von Edward Snowden enthüllt.', confidence: 0.4 });
  check('ohne Suche: die Geschichte geht nicht hinaus', r.said.includes('Da bin ich mir nicht sicher') && !r.said.includes('NSA'), r.said);

  console.log('\n6. What is not a question about a named thing');
  for (const q of ['what was that?', 'what was your last answer', 'tell me about your day', 'tell me a joke', 'explain it', 'what was the last song', 'tell me about love', 'why did you say that', 'what is up and how are you', 'what is the archive and how do I publish', 'what was the Monday meeting', 'erzähl mir von deinem Tag', 'erzähl mir einen Witz', 'was war das Thema gestern', 'was war los', 'erklär mir das', Q.joke.slice(12), Q.earth.slice(12)]) {
    check(`"${q}" is not looked up`, namedThing(q) === null, JSON.stringify(namedThing(q)));
  }
  for (const q of ['who was Edward Snowden?', 'what happened at Chernobyl', 'tell me about the Crypto AG scandal', 'what do you know about GPT-4?', 'how does TLS work?', 'I read a book. What was Operation Rubicon?', 'was weißt du über XFTP?', 'Wer war Einstein?', 'what was operation rubicon']) {
    check(`CONTROL: "${q}" is`, namedThing(q) !== null);
  }
  await db.query(
    `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json) VALUES (1, 1, 'member-b', 'Bob', now(), 'text', 'hello', '{}')`,
  );
  // Since CCB-S6-074 the program says it itself, in one plain sentence, and no model is asked.
  const plainly = (said: string): boolean => /names (?:stay on|leave) this server/.test(said);
  r = await ask('Cinderella, who was Bob?', { says: 'Somebody who says hello.' });
  check('a member of the room is not sent to a search engine, and she says why', r.searched.length === 0 && r.memory === 0 && plainly(r.said), JSON.stringify(r));
  r = await ask('Cinderella, who is Bob?', { says: 'Somebody who says hello.', model: 'LOOKUP' });
  check('  not even when the model calls it a web search', r.searched.length === 0 && plainly(r.said), JSON.stringify(r));
  await db.query("UPDATE messages SET content_swept_at = now(), text_body = NULL, raw_json = '{}'::jsonb WHERE sender_member_id = 'member-b'");
  process.env['SESSION_SECRET'] ??= 'a-made-up-secret-for-this-check-only-0123456789';
  await markEmptiedNames(db);
  r = await ask('Cinderella, who was Bob?', { says: 'Somebody who says hello.' });
  check('  nor one whose name is only a fingerprint here (CCB-S6-072)', r.searched.length === 0, JSON.stringify(r));
  r = await ask('Cinderella, look up who Bob is', { says: 'x', model: 'LOOKUP' });
  check('  nor when she is told outright to look them up (CCB-S6-074; until then she did)', r.searched.length === 0 && plainly(r.said), JSON.stringify(r));
  r = await ask('Cinderella, who was Alan Turing?', { says: STORY });
  check('CONTROL: somebody who is not here is', r.searched.length === 1);
  r = await ask('Cinderella, what was the Book of Eli?', { says: 'My laws, bound.' });
  check('her own Book is not', r.searched.length === 0, JSON.stringify(r));

  resetIntentResolver();
  await pg.close();
  console.log(failures === 0 ? '\nAll named-thing checks passed.' : `\n${String(failures)} CHECK(S) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
