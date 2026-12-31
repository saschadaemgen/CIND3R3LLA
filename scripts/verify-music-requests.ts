/**
 * She understands what song is meant (CCB-S6-017, D-281).
 *
 * The real dialogue engine over a real library in PGlite, with a model resolver that answers as
 * the live one did: "conversation" for the "Tor only" sentence, MUSIC for the rest.
 *
 *   npx tsx scripts/verify-music-requests.ts
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { preApproveConsents } from './lib/pre-approved.js';
import { vector } from '@electric-sql/pglite-pgvector';
import type { T } from '@simplex-chat/types';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog, unknownResult } from '../src/interaction/intent.js';
import { setIntentResolver } from '../src/interaction/resolver.js';
import { ruleResolver } from '../src/interaction/rules.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import { libraryForBot, playlistTracks, setPlaylistTracks } from '../src/plugins/music/store.js';
import { parsePlayRequest, resolvePlay } from '../src/plugins/music/request.js';
import { setLogLevel } from '../src/log.js';
import { seededPromptRules } from './seeded-rules.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const DARK = 'SimpleGo OST - Through the Dark (Tor only)';
const OST = 'SimpleGo OST (Original Soundtrack)';

async function main(): Promise<void> {
  setLogLevel('error');
  process.env['DATABASE_URL'] ??= 'postgres://unused';
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));

  const bot = Number(((await db.query(`INSERT INTO cinderella_bot_profiles (slug, display_name) VALUES ('m-bot', 'Cinderella') RETURNING id`)).rows[0] as { id: string }).id);
  const track = async (title: string, artist = 'cannatoshi'): Promise<number> =>
    Number(((await db.query(`INSERT INTO cinderella_tracks (kind, title, artist, file_path, file_size, mime) VALUES ('music', $1, $2, 'x.mp3', 1, 'audio/mpeg') RETURNING id`, [title, artist])).rows[0] as { id: string }).id);
  const playlist = async (name: string, ids: number[], assigned = true): Promise<number> => {
    const id = Number(((await db.query('INSERT INTO cinderella_playlists (name) VALUES ($1) RETURNING id', [name])).rows[0] as { id: string }).id);
    await setPlaylistTracks(db, id, ids);
    if (assigned) await db.query(`INSERT INTO cinderella_playlist_assignments (bot_profile_id, playlist_id, mode) VALUES ($1, $2, 'on-request')`, [bot, id]);
    return id;
  };
  const alpha = await track('SimpleGo OST - v01.17-alpha');
  const neo = await track('SimpleGo OST - Knock Knock Neo');
  const walls = await track('SimpleGo OST - Four Walls, One Gate');
  const noise = await track('SimpleGo OST - Through the Noise');
  const ashes = await track('SimpleGo OST - Ashes and Encryption');
  const cyber = await track('CIND3R3LLA - THE BOOK OF ELI (Cyberpunk RmX)');
  const only = await track('Only With You', 'Aurora Night');
  const secret = await track('Secret Unassigned Song');
  const dark = await track(DARK);
  const ost = await playlist(OST, [alpha, neo, walls, noise, ashes]);
  await playlist('CIND3R3LLA', [cyber]);
  await playlist('Chillstep', [only]);
  await playlist('Hidden', [secret], false);
  await db.query(`UPDATE cinderella_playlist_tracks SET added_at = now() - interval '30 days'`);
  // Added to the soundtrack today, in the middle of the list: newest is not last.
  await setPlaylistTracks(db, ost, [alpha, neo, dark, walls, noise, ashes]);

  console.log('\n1. When a track joined a playlist survives saving it');
  const before = (await db.query('SELECT track_id, added_at FROM cinderella_playlist_tracks WHERE playlist_id = $1 ORDER BY track_id', [ost])).rows;
  await setPlaylistTracks(db, ost, (await playlistTracks(db, ost)).map((t) => t.id));
  const after = (await db.query('SELECT track_id, added_at FROM cinderella_playlist_tracks WHERE playlist_id = $1 ORDER BY track_id', [ost])).rows;
  check('saving again keeps every time', JSON.stringify(before) === JSON.stringify(after));

  let nowMs = Date.parse('2026-12-25T12:00:00Z');
  let item = 0;
  const played: (number | string)[] = [];
  const replies: string[] = [];
  const rules = await seededPromptRules();
  const engine = new InteractionEngine({
    capabilities: () => capabilityCatalog(['MUSIC', 'LOOKUP']),
    db,
    settings: () => normalizeInteraction(DEFAULT_INTERACTION),
    send: (_m, text) => {
      replies.push(text);
      return Promise.resolve();
    },
    now: () => nowMs,
    random: () => 0,
    personalize: () => Promise.resolve(null),
    rules: () => rules,
    music: () =>
      ({
        library: () => libraryForBot(db, bot),
        view: async () => ({ playlists: (await libraryForBot(db, bot)).playlists.map((p) => ({ name: p.name, trackCount: p.tracks.length, mode: 'on-request' })) }),
        facts: () => Promise.resolve({ tracks: 8, genres: [], playlists: 3 }),
        titleSong: () => Promise.resolve({ artist: 'cannatoshi', count: 1 }),
        playTitleSong: () => (played.push('title-song'), Promise.resolve('sent')),
        playById: (_g: number, id: number) => (played.push(id), Promise.resolve('sent')),
        playFromPlaylist: async (_g: number, name: string) => {
          const held = (await libraryForBot(db, bot)).playlists.some((p) => p.name.toLowerCase() === name.toLowerCase());
          if (held) played.push(`list:${name}`);
          return held ? 'sent' : 'empty';
        },
        playByTitle: () => Promise.resolve('unknown'),
        playByArtist: (_g: number, a: string) => Promise.resolve(a === 'aurora night' ? (played.push('artist'), 'sent') : 'empty'),
        playByGenre: () => Promise.resolve('empty'),
        playSomething: () => (played.push('something'), Promise.resolve('sent')),
        tracksOf: async (name: string) => {
          const list = (await libraryForBot(db, bot)).playlists.find((p) => p.name === name);
          return list ? { playlist: name, items: list.tracks.map((t) => ({ id: t.id, title: '' })), total: list.tracks.length } : null;
        },
      }) as never,
    runTx: async (fn: (q: Queryable) => Promise<unknown>) => fn(db),
  } as unknown as InteractionDeps);
  setIntentResolver({
    name: 'live-like',
    resolve: (text, ctx) =>
      /tor only|tor safe|chess/i.test(text) ? Promise.resolve(unknownResult('en')) : ruleResolver.resolve(text, ctx),
  });

  let last = '';
  /** `later: false` is a reply to her last message, a moment later (CCB-S6-050). */
  const say = async (text: string, later = true): Promise<{ played: (number | string)[]; reply: string }> => {
    nowMs += later ? 3_600_000 : 20_000;
    played.length = 0;
    replies.length = 0;
    item += 1;
    await engine.handle({
      groupId: 1, groupName: 'demo', itemId: item, sharedMsgId: undefined, senderMemberId: 'sascha', senderDisplayName: 'Sascha',
      sentAt: new Date(nowMs).toISOString(), type: 'text', text, linkPreview: undefined, file: undefined, forwarded: false, quotedFromBot: !later, ...(later ? {} : { quotedText: last }), raw: {} as T.AChatItem,
    } satisfies CapturedMessage);
    last = replies.at(-1) ?? last;
    return { played: [...played], reply: replies.join(' | ') };
  };
  const plays = async (text: string, what: number | string): Promise<void> => {
    const r = await say(text);
    check(`"${text}"`, r.played.length === 1 && r.played[0] === what, `played ${JSON.stringify(r.played)} ${r.reply}`);
  };

  console.log('\n2. The three sentences, as written');
  await plays('Cinderella can y play Tor only 4 me ?', dark);
  await plays('Cinderella play the latest track from the SimpleGo OST 4 me ', dark);
  await plays('Cinderella play Through the dark ', dark);

  console.log('\n3. Parts of a title, typing slips, casual spelling, German');
  await plays('Cinderella play thrugh the dark', dark);
  await plays('Cinderella play tor only', dark);
  await plays('Cinderella can u play knock knock neo pls', neo);
  // A named remix is her title song's, which picks that version (CCB-S6-008).
  await plays('Cinderella plz play cyberpunk rmx for me', 'title-song');
  await plays('Cinderella play ashes and encription', ashes);
  await plays('Cinderella kannst du Tor only spielen?', dark);
  await plays('Cinderella spiel mir bitte Through the Noise', noise);
  await plays('Cinderella let me hear four walls', walls);

  console.log('\n4. Into a playlist');
  await plays('Cinderella play the newest one from the SimpleGo OST', dark);
  await plays('Cinderella play the last one you got', dark);
  await plays('Cinderella play the first track from the SimpleGo OST', alpha);
  await plays('Cinderella play track 4 from the SimpleGo OST', walls);
  await plays('Cinderella play something from the SimpleGo OST', `list:${OST}`);
  await plays('Cinderella play anything from chillstep', 'list:Chillstep');
  await plays('Cinderella play the SimpleGo OST', `list:${OST}`);
  await plays('Cinderella play aurora night', 'artist');

  console.log('\n5. Several fit: she asks');
  let r = await say('Cinderella play through');
  check('she names both, numbered, and plays nothing', r.played.length === 0 && /1\. .*Through.* 2\. .*Through/.test(r.reply), r.reply);
  r = await say('2', false);
  check('a number answers', r.played.length === 1 && [dark, noise].includes(r.played[0] as number), JSON.stringify(r.played));
  await say('Cinderella play through');
  r = await say('the noise one', false);
  check('a title answers', r.played[0] === noise, `${JSON.stringify(r.played)} ${r.reply}`);

  console.log('\n6. Nothing fits');
  r = await say('Cinderella play the darkness falls');
  check('she offers what comes near', r.played.length === 0 && r.reply.includes('closest') && r.reply.includes(DARK), JSON.stringify(r));
  r = await say('Cinderella play Bohemian Rhapsody');
  check('or names her playlists, and no invented title', r.played.length === 0 && r.reply.includes(OST) && !/Bohemian/i.test(r.reply), JSON.stringify(r));
  r = await say('Cinderella play Secret Unassigned Song');
  check('a track outside her playlists does not exist for her', r.played.length === 0 && !r.reply.includes('Secret'), r.reply);

  console.log('\n7. Not a music request');
  r = await say('Cinderella, is Tor safe?');
  check('a Tor question without a play word plays nothing', r.played.length === 0 && !r.reply.includes('🎵'), r.reply);
  r = await say('Cinderella can you play chess?');
  check('"can you play chess" is not turned into music', r.played.length === 0 && !r.reply.includes('🎵'), r.reply);
  await plays('Cinderella play your title song', 'title-song');

  console.log('\n8. The parser');
  for (const [text, want] of [
    ['can y play Tor only 4 me ?', 'tor only'], ['can u play x pls', 'x'], ['could you please play x for me', 'x'],
    ['leg x auf', 'x'], ['ich will x hören', 'x'], ['publish me', null], ['is Tor safe?', null], ['I will play later', null],
  ] as const) {
    check(`"${text}"`, parsePlayRequest(text) === want, String(parsePlayRequest(text)));
  }
  const lib = await libraryForBot(db, bot);
  check('"simplego ost" alone names the playlist, not eight titles', resolvePlay(lib, 'simplego ost').kind === 'playlist');

  await pg.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
