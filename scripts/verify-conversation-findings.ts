/**
 * CCB-S6-003: the four faults of the operator's conversation test.
 *
 * Drives the REAL dialogue engine and the real consent write path against PGlite, in both
 * languages. The model, the music library and the web search are spies.
 *
 *   npx tsx scripts/verify-conversation-findings.ts
 */

import './lib/made-up-secret.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { preApproveConsents } from './lib/pre-approved.js';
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
  await preApproveConsents((sql) => pg.exec(sql));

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
        titleSong: () => Promise.resolve(artist === null ? null : { artist, count: 3 }),
        playTitleSong: (_g: number, words: string) => {
          music.push(`titlesong:${words}`);
          return Promise.resolve('sent');
        },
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
  let last = '';
  /** `answers`: it replies to her last message, as an answer does since CCB-S6-050. */
  async function say(text: string, member = 'member-a', answers = false): Promise<string[]> {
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
      quotedFromBot: answers,
      ...(answers ? { quotedText: last } : {}),
      raw: {} as T.AChatItem,
    } satisfies CapturedMessage);
    last = replies.at(-1) ?? last;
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
      const answers = /^(yes|ja|hide|delete|verbergen)$/.test(step);
      said.push(...(await say(answers ? step : `cinderella ${step}`, member, answers)));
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
  const caught = (await say('no', 'net', true)).join('');
  check('a forgotten value is removed before sending', caught.includes('for Cinderella') && !caught.includes('{total}'), caught);
  check('...and logged as a fault', faults.some((f) => f.includes('{total}')));
  settings = normalizeInteraction(DEFAULT_INTERACTION);

  console.log('\n2. A follow-up that speaks to her needs no name, for a bot set to listen that way');
  settings = normalizeInteraction({ ...DEFAULT_INTERACTION, goesOn: 'window' });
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
  // A question put to her in a conversation gets the honest line now (CCB-S6-057, D-324); this
  // check used to demand silence. Chatter between members still gets nothing.
  check('a question to her that the model cannot answer gets one honest line', (await say('are you sure?')).join() === DEFAULT_INTERACTION.persona.en.noWords);
  nowMs += 2_000;
  check('control: chatter the model cannot answer stays silent', (await say('I will push it tonight')).length === 0);

  settings = normalizeInteraction(DEFAULT_INTERACTION);

  console.log('\n3. A play request that names no title plays something');
  for (const text of ['play one of your songs', 'play something', 'play a song']) {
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

  console.log('\n4b. One Book of Eli: her rule book and her title song (CCB-S6-008)');
  const plainly = (said: string[]): string => said.join('\n').replace(/^@\S+[,:]?\s*/, '');
  for (const text of ['what is the book of eli?', 'what is the Book of Elii?', 'tell me about the book of ely', 'was ist das Buch von Elli?']) {
    later();
    const said = plainly(await say(`cinderella ${text}`));
    check(`"${text}" names both in one answer, no law, never two i`, /(rule book|Regelbuch)/.test(said) && /(title song|Titelsong)/.test(said) && said.includes('cannatoshi') && said.includes('3') && !/Law \d|HARD LIMIT|Elii|with two i/i.test(said), said);
  }
  later();
  const shown = plainly(await say('cinderella show me the Book of Eli'));
  check('asking to be shown the Book says what it holds, and no law', /holds the \d+ laws/.test(shown) && shown.includes('Book of Eli ') && !/Law \d|HARD LIMIT|Elii/.test(shown), shown.slice(0, 80));
  for (const text of ['who is your song about?', 'is that song about you?', 'um wen geht es in deinem Titelsong?']) {
    later();
    const said = plainly(await say(`cinderella ${text}`));
    check(`"${text}": about her`, /^🎵 (About me|Über mich)/.test(said), said);
  }
  for (const text of ['play your title song', 'play your song', 'play the book of eli', 'play the cyberpunk remix of the book of eli', 'spiel deinen Titelsong']) {
    later();
    music.length = 0;
    await say(`cinderella ${text}`);
    check(`"${text}" plays the title song`, music.some((m) => m.startsWith('titlesong:')) && !music.includes('something'), music.join(','));
  }
  later();
  await say('cinderella what is the book of eli?');
  music.length = 0;
  nowMs += 5_000;
  await say('cinderella yes');
  check('a plain "yes" takes the offer to play one', music.some((m) => m.startsWith('titlesong:')), music.join(','));
  later();
  artist = null;
  const without = plainly(await say('cinderella what is the book of eli?'));
  check('with no such track she claims no song', without.includes('rule book') && !without.includes('song'), without);
  artist = 'cannatoshi';

  console.log('\n4c. The yes that names the picture (CCB-S6-008)');
  const consentOf = async (member: string): Promise<{ opted: string; picture: string | null; reactions: string | null } | undefined> =>
    (await db.query<{ opted: string; picture: string | null; reactions: string | null }>('SELECT opted_in_at::text AS opted, picture_consented_at::text AS picture, reactions_consented_at::text AS reactions FROM consent WHERE member_id = $1', [member])).rows[0];
  later();
  const asked = plainly(await say('cinderella publish me', 'member-new'));
  check('before the yes she says that name and picture appear', asked.includes('your profile picture will appear next to your posts'), asked);
  check('  and that reactions are counted without the name', asked.includes('Your reactions to public posts are counted there too, without your name.'), asked);
  check('  and nothing is recorded yet', (await consentOf('member-new')) === undefined);
  nowMs += 3_000;
  await say('yes', 'member-new', true);
  const fresh = await consentOf('member-new');
  check('the yes records picture and reactions', Boolean(fresh?.picture) && Boolean(fresh?.reactions));
  await recordOptIn(db, 'member-old', '2026-01-01T00:00:00Z');
  const startBefore = await consentOf('member-old');
  later();
  const again = plainly(await say('cinderella publish me', 'member-old'));
  check('a member who already publishes is asked for picture and reactions in one question', /already public/.test(again) && /profile picture/.test(again) && /reactions to public posts/.test(again), again);
  nowMs += 3_000;
  await say('yes', 'member-old', true);
  const after = await consentOf('member-old');
  check('  the yes adds both and keeps the start date', Boolean(after?.picture) && Boolean(after?.reactions) && after?.opted === startBefore?.opted, JSON.stringify([startBefore, after]));
  await db.query(`UPDATE consent SET reactions_consented_at = NULL WHERE member_id = 'member-old'`);
  later();
  const only = plainly(await say('cinderella publish me', 'member-old'));
  check('a member who confirmed the picture earlier is asked for the reactions alone', /reactions to public posts/.test(only) && !/profile picture/.test(only), only);
  nowMs += 3_000;
  await say('yes', 'member-old', true);
  check('  the yes adds them', Boolean((await consentOf('member-old'))?.reactions));
  await recordOptOut(db, 'member-old', new Date(nowMs).toISOString());
  const gone = await consentOf('member-old');
  check('unpublish takes both permissions back', gone?.picture === null && gone?.reactions === null);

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
