/**
 * CCB-S6-003: the four faults of the operator's conversation test.
 *
 * Drives the REAL dialogue engine and the real consent write path against PGlite, in both
 * languages. The model, the music library and the web search are spies.
 *
 *   npx tsx scripts/verify-conversation-findings.ts
 */

import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { T } from '@simplex-chat/types';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { CapturedMessage } from '../src/capture/message.js';
import type { Queryable } from '../src/db/pool.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import {
  DEFAULT_INTERACTION,
  normalizeInteraction,
  type InteractionSettings,
} from '../src/interaction/settings.js';
import { setLogLevel, log } from '../src/log.js';
import { seededPromptRules } from './seeded-rules.js';
import { BotPersonalityService } from '../src/profiles/bot-personality.js';
import { PromptRuleService } from '../src/interaction/prompt-rule-service.js';
import { ModerationService } from '../src/moderation/service.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? ` - ${detail}` : ''}`);
}

const SLOT = /\{\w+\}/;
let nowMs = Date.parse('2026-12-22T16:45:00.000Z');

async function main(): Promise<void> {
  setLogLevel('error');
  process.env['DATABASE_URL'] ??= 'postgres://unused';
  const faults: string[] = [];
  const realError = log.error.bind(log);
  log.error = (m: string): void => {
    faults.push(m);
  };

  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return { rows: res.rows as never[], rowCount: res.affectedRows ?? res.rows.length };
    },
  };
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);

  let settings: InteractionSettings = normalizeInteraction(DEFAULT_INTERACTION);
  const replies: string[] = [];
  const music: string[] = [];
  const searches: string[] = [];
  let talk: string | null = null;
  let artist: string | null = 'cannatoshi';

  const bookRules = await seededPromptRules();
  const engine = new InteractionEngine({
    capabilities: () => capabilityCatalog(['MUSIC', 'LOOKUP']),
    db,
    settings: () => settings,
    send: (_msg, text) => {
      replies.push(text);
      return Promise.resolve();
    },
    now: () => nowMs,
    random: () => 0,
    personalize: (request) =>
      Promise.resolve(request.mode === 'conversation' ? talk : null),
    rules: () => bookRules,
    music: () =>
      ({
        artistOfTitle: () => Promise.resolve(artist),
        playByTitle: (_g: number, title: string) => {
          music.push(`title:${title}`);
          return Promise.resolve('unknown');
        },
        playSomething: () => {
          music.push('something');
          return Promise.resolve('sent');
        },
        playByArtist: () => Promise.resolve('empty'),
        playFromPlaylist: () => Promise.resolve('empty'),
        playByGenre: () => Promise.resolve('empty'),
        facts: () => Promise.resolve({ tracks: 3, genres: [], playlists: 1 }),
        view: () => Promise.resolve({ playlists: [] }),
      }) as never,
    webSearch: () =>
      ({
        available: () => true,
        search: (query: string) => {
          searches.push(query);
          return Promise.resolve({ kind: 'failed', failure: 'no-results', detail: '' });
        },
      }) as never,
    runTx: async (fn: (q: Queryable) => Promise<unknown>) => fn(db),
  } as unknown as InteractionDeps);

  let itemId = 1;
  async function say(text: string, member = 'member-a'): Promise<string[]> {
    replies.length = 0;
    await engine.handle({
      groupId: 1,
      groupName: 'demo',
      itemId: itemId++,
      sharedMsgId: undefined,
      senderMemberId: member,
      senderDisplayName: 'Alice',
      sentAt: new Date(nowMs).toISOString(),
      type: 'text',
      text,
      linkPreview: undefined,
      file: undefined,
      forwarded: false,
      quotedFromBot: false,
      raw: {} as T.AChatItem,
    } satisfies CapturedMessage);
    return [...replies];
  }
  const later = (): void => {
    nowMs += 3_600_000;
  };

  console.log('\n1. No reply ever carries a raw placeholder, in either language');
  const walks: [string, string[]][] = [
    ['en', ['publish me', 'yes', 'unpublish me', 'yes', 'hide', 'restore my words', 'yes']],
    ['en', ['publish me', 'yes', 'unpublish me', 'yes', 'delete', 'delete']],
    ['de', ['veröffentliche mich', 'ja', 'widerrufe meine zustimmung', 'ja', 'verbergen', 'hole meine worte zurück', 'ja']],
  ];
  let n = 0;
  for (const [lang, walk] of walks) {
    const member = `walker-${++n}`;
    const said: string[] = [];
    for (const step of walk) {
      nowMs += 20_000;
      said.push(...(await say(`cinderella ${step}`, member)));
    }
    const raw = said.filter((r) => SLOT.test(r));
    check(`${lang} consent walk ${n}: ${said.length} replies, none with a slot`, said.length >= 4 && raw.length === 0, raw.join(' | ').slice(0, 120));
    check(
      `${lang} walk ${n}: the publish confirmation names her`,
      said.some((r) => /Cinderella, (unpublish|widerrufe)/.test(r)),
    );
  }
  check('no send-time fault was needed for any of it', !faults.some((f) => f.includes('placeholder')), faults.join(' / '));

  // Every literal call site supplies every slot of its template, so none relies on the net.
  const source = readFileSync(new URL('../src/interaction/engine.ts', import.meta.url), 'utf8');
  const calls = [...source.matchAll(/this\.reply\(\s*msg,\s*s,\s*[\w.]+,\s*'(\w+)',\s*(\{[^{}]*\})/g)];
  const missing: string[] = [];
  for (const [, key, vars] of calls) {
    for (const lang of ['en', 'de']) {
      const template = (DEFAULT_INTERACTION.persona[lang] as Record<string, string>)[key ?? ''] ?? '';
      for (const [, slot] of template.matchAll(/\{(\w+)\}/g)) {
        if (slot !== 'wake' && !new RegExp(`(?<![\\w])${slot}(?![\\w])`).test(vars ?? '')) {
          missing.push(`${lang}.${key ?? ''}{${slot ?? ''}}`);
        }
      }
    }
  }
  check(`all ${calls.length} literal reply calls supply their slots`, calls.length > 40 && missing.length === 0, [...new Set(missing)].join(', '));

  // The net itself: an operator template with a slot nothing fills.
  settings = normalizeInteraction({
    persona: { en: { cancelled: 'Dropped {total} for {wake} {notaslot}.' } },
  });
  later();
  await say('cinderella publish me', 'net');
  const caught = (await say('cinderella no', 'net')).join('');
  check('a forgotten value is removed before sending', caught.includes('for Cinderella') && !caught.includes('{total}'), caught);
  check('...and logged as a fault', faults.some((f) => f.includes('{total}')));
  settings = normalizeInteraction(DEFAULT_INTERACTION);

  console.log('\n2. A follow-up that speaks to her needs no name');
  talk = 'I would start small.';
  later();
  await say('cinderella I am thinking about Rust');
  nowMs += 9_000;
  check('"And what would you do in my place?" is answered', (await say('And what would you do in my place?')).length === 1);
  nowMs += 2_000;
  talk = 'Yes, I am sure.';
  check('"No, that\'s wrong. Are you sure?" is answered', (await say("No, that's wrong. Are you sure?")).length === 1);
  nowMs += 2_000;
  talk = 'x';
  check('control: chatter that does not address her stays unanswered', (await say('I will push it tonight')).length === 0);
  check('control: another member gets nothing', (await say('what do you think?', 'member-b')).length === 0);
  later();
  check('control: outside the window, nothing', (await say('what would you do?')).length === 0);
  talk = null;
  await say('cinderella I am thinking about Rust');
  talk = 'a';
  await say('cinderella hm');
  talk = null;
  nowMs += 2_000;
  check('control: a follow-up the model cannot answer stays silent', (await say('are you sure?')).length === 0);

  console.log('\n3. A play request that names no title plays something');
  for (const text of ['play your song', 'play something', 'play a song']) {
    later();
    music.length = 0;
    const said = await say(`cinderella ${text}`);
    check(`"${text}" plays`, music.includes('something') && said.length === 0, `${music.join(',')} ${said.join('')}`);
  }
  later();
  music.length = 0;
  await say('cinderella play Harbour Lights');
  check('control: a named title is not replaced by a random one', !music.includes('something'), music.join(','));

  console.log('\n4. A question about her Book is not searched on the web');
  for (const text of ['what is the book of eli?', 'what is the Book of Elii?']) {
    later();
    searches.length = 0;
    talk = 'My laws.';
    await say(`cinderella ${text}`);
    check(`"${text}" reaches no web search`, searches.length === 0, searches.join(','));
  }
  later();
  searches.length = 0;
  await say('cinderella what is hawking radiation?');
  check('control: an ordinary definition question still is', searches.length === 1, searches.join(','));

  console.log('\n4b. Her song (one i) and her rule book (two i) are told apart');
  const cases: [string, RegExp][] = [
    ['what is the book of eli?', /^🎵 The Book of Eli is my song by cannatoshi\. With two i, the Book of Elii is my rule book/],
    ['what is the Book of Elii?', /^📕 The Book of Elii is my rule book.*With one i, The Book of Eli is my song by cannatoshi\.$/],
    ['tell me about the book of eli', /my song by cannatoshi/],
    ['was ist das Buch von Elii?', /mein Regelbuch.*mein Song von cannatoshi/],
  ];
  for (const [text, shape] of cases) {
    later();
    const said = (await say(`cinderella ${text}`)).join('\n').replace(/^@\S+[,:]?\s*/, '');
    check(`"${text}" is answered without a law`, shape.test(said) && !/Law \d|HARD LIMIT/.test(said), said);
  }
  later();
  const shown = (await say('cinderella show me the Book of Elii')).join('');
  check('asking to be shown the Book says what it holds, and no law', /holds the \d+ laws/.test(shown) && !/Law \d|HARD LIMIT/.test(shown), shown.slice(0, 80));
  later();
  music.length = 0;
  await say('cinderella play the book of eli');
  check('"play the book of eli" plays the song', music.some((m) => m.includes('book of eli')), music.join(','));
  later();
  artist = null;
  const without = (await say('cinderella what is the book of eli?')).join('');
  check('with no such track she claims no song', without.includes('rule book') && !without.includes('song'), without);
  artist = 'cannatoshi';

  console.log('\n5. A save leaves no reply without a character, rules or ladders');
  const bot = await db.query(
    `INSERT INTO cinderella_bot_profiles (slug, display_name, origin) VALUES ('probe-bot', 'Probe', 'FIRST ORIGIN') RETURNING id`,
  );
  const id = Number((bot.rows[0] as { id: string }).id);
  const personalities = await BotPersonalityService.load(db);
  await personalities.refreshFor(id);
  const rules = await PromptRuleService.load(db);
  await rules.refreshFor(id);
  const ladders = await ModerationService.load(db);
  await ladders.refreshFor(id);
  await db.query(`UPDATE cinderella_bot_profiles SET origin = 'SECOND ORIGIN' WHERE id = $1`, [id]);
  const before = rules.get(id);
  personalities.invalidate();
  rules.invalidate();
  ladders.invalidate();
  check('right after a save the personality is still there', personalities.get(id) !== null);
  check('...and the ladders', ladders.get(id) !== null);
  check('...and this bot\'s own rulebook', rules.get(id) === before);
  await new Promise((resolve) => setTimeout(resolve, 300));
  check('and the new value arrives', personalities.get(id)?.origin === 'SECOND ORIGIN');

  console.log('\n6. The music rules state what she has and tell her not to raise it');
  const musicRules = await db.query(`SELECT rule_text FROM cinderella_prompt_rules WHERE applies_when = 'has-music'`);
  const text = (musicRules.rows as { rule_text: string }[]).map((row) => row.rule_text).join(' ');
  check('"Do not bring music up yourself" is in', text.includes('Do not bring music up yourself'));
  check('the old invitation is gone', !text.includes('genuinely fits'));

  log.error = realError;
  await pg.close();
  console.log(failures === 0 ? '\nPASS' : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
