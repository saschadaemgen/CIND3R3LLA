/**
 * "Publish me too" is a member speaking for themselves (CCB-S6-033, D-295).
 *
 * Every sentence goes through the REAL engine, once with the rules and once with the rules and
 * the model together, the way production runs. The model's answers are RECORDED: what
 * production's own model wrote for each sentence on 2026-12-26 and -27, and beside it the worst
 * it could write. What is looked at is what a member would read and what stands in the consent
 * table: her question, her refusal, and that one message alone never publishes anything.
 *
 *   npx tsx scripts/verify-own-consent.ts
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { preApproveConsents } from './lib/pre-approved.js';
import type { CapturedMessage } from '../src/capture/message.js';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog, type Intent, type IntentResult } from '../src/interaction/intent.js';
import { createOllamaIntentResolver } from '../src/interaction/ollama-resolver.js';
import { resetIntentResolver, setIntentResolver } from '../src/interaction/resolver.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import { whoseConsent } from '../src/interaction/consent-target.js';
import { CONSENT_PHRASES } from '../src/interaction/rules.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

type Way = 'the rules' | 'the model' | 'a model that is wrong';
type Kind = 'asked' | 'refused' | 'whose' | 'done' | 'else';

interface Case {
  text: string;
  intent: Intent;
  /** What production's model put into the slot; undefined: nothing. */
  model?: string;
  /** The worst it could put there. */
  wrong?: string;
  sender?: string;
  de?: boolean;
}

const OWN: Case[] = [
  { text: 'cinderella please publish me too', intent: 'PUBLISH', model: 'me' },
  { text: 'cinderella publish me', intent: 'PUBLISH', wrong: 'me' },
  { text: 'cinderella publish myself', intent: 'PUBLISH', wrong: 'myself' },
  { text: 'cinderella publish my posts', intent: 'PUBLISH', wrong: 'my posts' },
  { text: 'cinderella publish everything of mine', intent: 'PUBLISH', wrong: 'mine' },
  { text: 'cinderella please unpublish me', intent: 'UNPUBLISH', wrong: 'me' },
  { text: 'Cinderella, veröffentliche mich auch', intent: 'PUBLISH', wrong: 'mich', de: true },
  { text: 'Cinderella, veröffentliche meine Beiträge', intent: 'PUBLISH', wrong: 'meine Beiträge', de: true },
  { text: 'Cinderella, nimm mich raus', intent: 'UNPUBLISH', wrong: 'mich', de: true },
  { text: 'cinderella publish WILLOW', intent: 'PUBLISH', model: 'WILLOW', sender: 'WILLOW' },
  { text: 'cinderella unpublish WILLOW please', intent: 'UNPUBLISH', model: 'WILLOW', sender: 'WILLOW' },
  { text: 'cinderella restore my posts', intent: 'RESTORE', wrong: 'me' },
  { text: 'cinderella bring them back', intent: 'RESTORE', wrong: 'me' },
  { text: 'Cinderella, stelle meine Worte wieder her', intent: 'RESTORE', wrong: 'meine Worte', de: true },
];
const OTHER: (Case & { name: string })[] = [
  { text: 'cinderella publish Bob too', intent: 'PUBLISH', model: 'Bob', wrong: 'me', name: 'Bob' },
  { text: 'cinderella publish him', intent: 'PUBLISH', model: 'him', wrong: 'me', name: 'that member' },
  { text: 'cinderella publish him too', intent: 'PUBLISH', model: 'him', name: 'that member' },
  { text: 'cinderella publish my friend', intent: 'PUBLISH', model: 'my friend', wrong: 'me', name: 'that member' },
  { text: 'cinderella publish me and Bob', intent: 'PUBLISH', model: 'Bob', name: 'Bob' },
  { text: 'cinderella publish me and him', intent: 'PUBLISH', model: 'me', name: 'that member' },
  { text: 'cinderella publish us', intent: 'PUBLISH', model: 'us', name: 'that member' },
  { text: 'cinderella unpublish her', intent: 'UNPUBLISH', model: 'her', wrong: 'me', name: 'that member' },
  { text: 'cinderella unpublish her posts', intent: 'UNPUBLISH', model: 'her', name: 'that member' },
  { text: 'Cinderella, veröffentliche Anna', intent: 'PUBLISH', model: 'Anna', wrong: 'mich', name: 'Anna', de: true },
  { text: 'Cinderella, veröffentliche meinen Bruder', intent: 'PUBLISH', wrong: 'mich', name: 'dieses Mitglied', de: true },
  { text: 'cinderella restore @Bob', intent: 'RESTORE', name: 'Bob' },
  { text: 'cinderella publish them', intent: 'PUBLISH', model: 'them', wrong: 'me', name: 'that member' },
];
const UNCLEAR: (Case & { ask: string })[] = [
  { text: 'cinderella publish Lily', intent: 'PUBLISH', model: 'Lily', sender: 'Lily Go', ask: 'publish me' },
  { text: 'cinderella publish my recipes', intent: 'PUBLISH', wrong: 'recipes', ask: 'publish me' },
  { text: 'cinderella unpublish Lily', intent: 'UNPUBLISH', model: 'Lily', sender: 'Lily Go', ask: 'unpublish me' },
];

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
  await preApproveConsents((sql) => pg.exec(sql));
  const bot = Number(((await db.query(`INSERT INTO cinderella_bot_profiles (slug, display_name) VALUES ('own', 'Cinderella') RETURNING id`)).rows[0] as { id: string }).id);

  let answer: { intent: Intent; targetName?: string; lang: string } = { intent: 'UNKNOWN', lang: 'en' };
  const together = createOllamaIntentResolver(
    { enabled: true, baseUrl: 'http://127.0.0.1:1', model: 'recorded', timeoutMs: 1000 },
    {
      fetchImpl: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify({ intent: answer.intent, confidence: 0.97, slots: { targetName: answer.targetName ?? '' }, lang: answer.lang }) } }] }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        ),
    },
  );

  let clock = Date.parse('2026-12-26T22:00:00Z');
  let item = 0;
  let member = 0;
  const settings = normalizeInteraction(DEFAULT_INTERACTION);
  const said: string[] = [];
  const engine = new InteractionEngine({
    capabilities: () => capabilityCatalog(['PRICE', 'LOOKUP']),
    db,
    botProfileId: bot,
    settings: () => settings,
    now: () => clock,
    random: () => 0,
    send: (_m: CapturedMessage, t: string) => (said.push(t), Promise.resolve()),
  } as unknown as InteractionDeps);

  // One wording in each line since CCB-S6-073, and any of them may come.
  const REFUSALS = ['en', 'de'].flatMap((l) => (DEFAULT_INTERACTION.persona[l]?.refuseThirdParty ?? '').split('\n'));
  const refusesFor = (t: string, name: string): boolean => REFUSALS.some((line) => t.includes(line.split('{name}').join(name)));
  const kindOf = (t: string): Kind =>
    /Do you mean yourself|Meinst du dich selbst/.test(t)
      ? 'whose'
      : REFUSALS.some((line) => t.includes(line.slice(0, line.indexOf('{name}')).trim()))
        ? 'refused'
        : // Nobody in here has published, so there is nothing to take back, and that is said to the one who asks (CCB-S6-078).
          /yes|ja\b|^Nothing of yours is public|^Von dir ist nichts öffentlich/i.test(t)
          ? 'asked'
          : 'else';
  let last = '';
  /** Without her name it is a reply to her last message, as an answer is since CCB-S6-050. */
  const tell = async (who: string, name: string, text: string): Promise<string> => {
    said.length = 0;
    const answers = !/^cinderella/i.test(text);
    clock += 1_000;
    item += 1;
    await engine.handle({
      groupId: 1, groupName: 'demo', itemId: item, sharedMsgId: undefined, senderMemberId: who, senderDisplayName: name,
      sentAt: new Date(clock).toISOString(), type: 'text', text, linkPreview: undefined, file: undefined, forwarded: false, quotedFromBot: answers, ...(answers ? { quotedText: last } : {}), raw: {} as never,
    } as unknown as CapturedMessage);
    last = said.at(-1) ?? last;
    return said.join('\n');
  };
  const consents = async (): Promise<number> => Number(((await db.query('SELECT count(*) AS n FROM consent')).rows[0] as { n: string }).n);
  /** One sentence, one way, from a member nobody has seen before. */
  const ask = async (c: Case, way: Way): Promise<{ kind: Kind; text: string; who: string }> => {
    if (way === 'the rules') resetIntentResolver();
    else {
      const slot = way === 'the model' ? c.model : (c.wrong ?? c.model);
      answer = { intent: c.intent, lang: c.de ? 'de' : 'en', ...(slot === undefined ? {} : { targetName: slot }) };
      setIntentResolver(together);
    }
    member += 1;
    clock += 3_600_000;
    const who = `member-${String(member)}`;
    const text = await tell(who, c.sender ?? 'Ada', c.text);
    return { kind: kindOf(text), text, who };
  };
  const WAYS: Way[] = ['the rules', 'the model', 'a model that is wrong'];

  console.log('\n1. A member who speaks for themselves is asked, as always');
  for (const c of OWN) {
    for (const way of WAYS) {
      const r = await ask(c, way);
      check(`"${c.text}"${c.sender ? ` from ${c.sender}` : ''}, ${way}`, r.kind === 'asked', r.text);
    }
  }
  check('and not one of these messages published or changed anything', (await consents()) === 0, String(await consents()));

  const unread = CONSENT_PHRASES.filter((p) => whoseConsent(p, undefined, 'Ada').whose !== 'own');
  check(`every phrase of her own consent vocabulary speaks for the asker (${String(CONSENT_PHRASES.length)})`, CONSENT_PHRASES.length > 40 && unread.length === 0, unread.join(' | '));

  console.log('\n2. Somebody else stays refused, whoever asks');
  for (const c of OTHER) {
    for (const way of WAYS) {
      const r = await ask(c, way);
      check(`"${c.text}", ${way}: only ${c.name}`, r.kind === 'refused' && refusesFor(r.text, c.name), r.text);
      if (way === 'the rules') {
        await tell(r.who, 'Ada', 'yes');
        await tell(r.who, 'Ada', 'cinderella yes');
      }
    }
  }
  check('a "yes" afterwards publishes nobody: nothing was offered', (await consents()) === 0, String(await consents()));

  console.log('\n3. Where it cannot be told she asks, and does nothing');
  for (const c of UNCLEAR) {
    for (const way of WAYS) {
      const r = await ask(c, way);
      check(`"${c.text}"${c.sender ? ` from ${c.sender}` : ''}, ${way}`, r.kind === 'whose' && r.text.includes(`*${c.ask}*`), r.text);
      await tell(r.who, c.sender ?? 'Ada', 'yes');
    }
  }
  check('a "yes" to that question alone does nothing either', (await consents()) === 0, String(await consents()));
  for (const [de, intent, words] of [[false, 'PUBLISH', 'publish me'], [false, 'UNPUBLISH', 'unpublish me'], [false, 'RESTORE', 'restore my posts'], [true, 'PUBLISH', 'veröffentliche mich'], [true, 'UNPUBLISH', 'nimm mich raus'], [true, 'RESTORE', 'stelle meine Worte wieder her']] as const) {
    const r = await ask({ text: `cinderella ${words}`, intent, de }, 'the rules');
    check(`what she tells them to say works: "${words}"`, r.kind === 'asked', r.text);
  }

  console.log('\n4. The same handshake as any other, and no shortcut');
  const willow = await ask({ text: 'cinderella please publish me too', intent: 'PUBLISH', model: 'me', sender: 'WILLOW' }, 'the model');
  check('the sentence of 2026-12-26: she asks', willow.kind === 'asked' && !/Only me/.test(willow.text), willow.text);
  console.log(`      she says: ${willow.text.replace(/\n/g, ' ')}`);
  check('nothing is written before the yes', (await consents()) === 0);
  answer = { intent: 'UNKNOWN', lang: 'en' };
  await tell(willow.who, 'WILLOW', 'yes');
  const rows = (await db.query('SELECT member_id FROM consent')).rows as { member_id: string }[];
  check('after the yes it is that member, and nobody else', rows.length === 1 && rows[0]?.member_id === willow.who, JSON.stringify(rows));

  console.log('\n5. The refusal can carry no word for oneself');
  for (const word of ['me', 'myself', 'my friend', 'mich', 'him', 'us', '']) {
    const t = whoseConsent('publish somebody', word, 'Ada');
    check(`"${word}" is no name she could say`, t.whose !== 'other' || t.name === null, JSON.stringify(t));
  }

  console.log('\n6. Counter-test: with the guard taken out the fault is back');
  const before = (InteractionEngine.prototype as unknown as { notTheirOwnConsent: unknown }).notTheirOwnConsent;
  (InteractionEngine.prototype as unknown as Record<string, unknown>)['notTheirOwnConsent'] = async function (
    this: { reply(...a: unknown[]): Promise<void> },
    msg: unknown, s: unknown, lang: unknown, _i: unknown, result: IntentResult,
  ): Promise<boolean> {
    // What stood here until 2026-12-26.
    if (result.slots.targetName === undefined) return false;
    await this.reply(msg, s, lang, 'refuseThirdParty', { name: result.slots.targetName });
    return true;
  };
  // Straight from the slot, as a resolver could always fill it.
  setIntentResolver({ name: 'raw', resolve: () => Promise.resolve({ intent: 'PUBLISH', confidence: 0.97, slots: { targetName: 'me' }, lang: 'en' }) });
  let back = 0;
  for (const c of OWN.filter((x) => x.intent === 'PUBLISH')) {
    clock += 3_600_000;
    if (kindOf(await tell(`old-${String(++member)}`, 'Ada', c.text)) === 'refused') back++;
  }
  check('every one of the sentences for oneself is refused again', back === OWN.filter((x) => x.intent === 'PUBLISH').length, String(back));
  (InteractionEngine.prototype as unknown as Record<string, unknown>)['notTheirOwnConsent'] = before;
  clock += 3_600_000;
  check('and with it back in place the same slot does no harm', kindOf(await tell('again', 'Ada', 'cinderella please publish me too')) === 'asked');

  console.log(failures === 0 ? '\nAll own-consent checks passed.' : `\n${String(failures)} CHECK(S) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
