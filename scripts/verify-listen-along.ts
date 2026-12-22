/**
 * "Listen along" and the stream's player (CCB-S6-005, D-269).
 *
 * The rule of one sound at a time is driven through {@link RADIO_CORE}, the very code the
 * page runs, with a stand-in for the page. The server half is driven over a real instance:
 * off by default, absent when off and on the teaser, and nothing that stores anything.
 *
 * Whether a browser lets the sound start is not something this can show; that was done by
 * hand, in an embedded page of another origin.
 *
 *   npx tsx scripts/verify-listen-along.ts
 */

import * as argon2 from 'argon2';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import {
  createEmbedInstance,
  DEFAULT_EMBED_SETTINGS,
  normalizeEmbedSettings,
} from '../src/db/embeds.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import {
  LISTEN_SCRIPT,
  PLAYER_CSS,
  PLAYER_SCRIPT,
  PLAYER_STRINGS,
  RADIO_CORE,
} from '../src/web/front/player.js';
import type { AdminConfig, Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

interface Song {
  id: string;
  name: string;
}
interface Radio {
  state: { on: boolean; current: Song | null; waiting: Song | null; blocked: boolean };
  toggle(on: boolean): void;
  arrive(song: Song): void;
  ended(): void;
  hand(): void;
  handEnded(): void;
  skip(): void;
  refused(): void;
  tap(): void;
  removed(id: string): void;
}

/** A page with one radio element and any number of sounds the visitor started. */
function page(): { radio: Radio; sounding: () => string[]; hand: (on: boolean) => void; video: (on: boolean) => void } {
  let playing: string | null = null;
  let handPlaying = false;
  let video = false;
  const create = new Function(`return (${RADIO_CORE.replace(/^function createRadio/, 'function')});`)() as (
    env: unknown,
  ) => Radio;
  const radio = create({
    play: (s: Song) => {
      playing = s.id;
      handPlaying = false;
    },
    stop: () => {
      playing = null;
    },
    busy: () => handPlaying,
    videoOpen: () => video,
    render: () => undefined,
  });
  return {
    radio,
    sounding: () => [...(playing ? [playing] : []), ...(handPlaying ? ['hand'] : [])],
    hand: (on) => {
      handPlaying = on;
    },
    video: (on) => {
      video = on;
    },
  };
}

const A = { id: 'a', name: 'A' };
const B = { id: 'b', name: 'B' };
const C = { id: 'c', name: 'C' };

function rules(): void {
  console.log('\n1. One sound at a time');
  let p = page();
  p.radio.arrive(A);
  check('off: a new song does not start', p.sounding().length === 0 && p.radio.state.current === null);
  p.radio.toggle(true);
  p.radio.arrive(A);
  check('on: a new song starts', p.sounding().join() === 'a');

  p.radio.arrive(B);
  p.radio.arrive(C);
  check('while one plays, the next waits and only the newest', p.sounding().join() === 'a' && p.radio.state.waiting?.id === 'c');
  p.radio.ended();
  check('  and starts when it has ended', p.radio.state.current?.id === 'c' && p.radio.state.waiting === null);

  // The visitor presses play on a post.
  p.hand(true);
  p.radio.hand();
  check('a post started by hand stops the listen-along song', p.sounding().join() === 'hand' && p.radio.state.current === null);
  check('  and listen along stays on', p.radio.state.on);
  p.radio.arrive(A);
  check('a song arriving during it waits', p.sounding().join() === 'hand' && p.radio.state.waiting?.id === 'a');
  p.hand(false);
  p.radio.handEnded();
  check('  and starts when it has ended', p.sounding().join() === 'a');

  p.radio.arrive(B);
  p.radio.skip();
  check('skip goes to the waiting one', p.sounding().join() === 'b' && p.radio.state.waiting === null);
  p.radio.skip();
  check('skip with nothing waiting stops', p.sounding().length === 0);

  p.radio.arrive(A);
  p.radio.arrive(B);
  p.radio.toggle(false);
  check('off stops the listen-along song and empties the waiting place', p.sounding().length === 0 && p.radio.state.waiting === null);
  p.radio.ended();
  check('  and nothing follows', p.sounding().length === 0);

  p = page();
  p.radio.toggle(true);
  p.hand(true);
  p.radio.arrive(A);
  p.radio.toggle(false);
  check('off leaves a post the visitor started playing', p.sounding().join() === 'hand');

  p = page();
  p.radio.toggle(true);
  p.radio.arrive(A);
  p.radio.arrive(B);
  p.radio.removed('b');
  check('a withdrawn waiting song is forgotten', p.radio.state.waiting === null);
  p.radio.removed('a');
  check('a withdrawn playing song stops', p.sounding().length === 0 && p.radio.state.current === null);

  p = page();
  p.radio.toggle(true);
  p.video(true);
  p.radio.arrive(A);
  check('with a video open it asks for a tap instead of sounding', p.sounding().length === 0 && p.radio.state.blocked);
  p.video(false);
  p.radio.tap();
  check('  and the tap plays it', p.sounding().join() === 'a' && !p.radio.state.blocked);
  p.radio.refused();
  check('a refused play shows the tap line', p.radio.state.blocked);
}

async function server(): Promise<void> {
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return { rows: res.rows as never[], rowCount: res.affectedRows ?? res.rows.length };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  const root = mkdtempSync(join(tmpdir(), 'cinderella-listen-'));
  const adminCfg: AdminConfig = {
    adminPort: 0,
    adminUsername: 'operator',
    adminPasswordHash: await argon2.hash('verify-listen-password'),
    sessionSecret: 'verify-listen-session-secret-0123456789',
    publicOrigin: 'https://archive.example.test',
    rpId: 'archive.example.test',
    webauthnOrigin: 'https://archive.example.test',
    rpName: 'Cinderella',
  };
  const cfg = {
    botDisplayName: 'Cinderella',
    simplexDbPrefix: './x',
    simplexFilesFolder: './x',
    groupName: 'test',
    mediaRoot: root,
    musicRoot: root,
    assetRoot: root,
    avatarPath: '',
    databaseUrl: 'postgres://x',
    logLevel: 'error',
  } as Config;
  const settings = await SettingsService.load(db, cfg.logLevel);
  const security = await SecurityService.load(db);
  registerNav();
  const app = buildServer({
    db,
    adminCfg,
    cfg,
    settings,
    security,
    mediaRoot: root,
    plugins: PluginService.withDefaults(db),
    registerViews: registerAdminViews,
  });
  await app.ready();

  console.log('\n2. The setting and where the switch is');
  check('off by default', !normalizeEmbedSettings({}).listenAlong);
  const off = await createEmbedInstance(db, 'Off', { ...DEFAULT_EMBED_SETTINGS, seamless: true });
  const on = await createEmbedInstance(db, 'On', { ...DEFAULT_EMBED_SETTINGS, seamless: true, listenAlong: true });
  const get = async (url: string): Promise<{ status: number; body: string }> => {
    const r = await app.inject({ method: 'GET', url });
    return { status: r.statusCode, body: r.body };
  };
  const has = (body: string): boolean => body.includes('id="listen"');
  for (const [label, suffix] of [['the page', ''], ['the framed view', '?view=frame']] as const) {
    check(`on: ${label} offers it`, has((await get(`/embed/${on.id}${suffix}`)).body));
    const without = (await get(`/embed/${off.id}${suffix}`)).body;
    check(`off: ${label} does not, and carries none of it`, !has(without) && !without.includes('createRadio'));
  }
  const teaser = (await get(`/embed/${on.id}?view=teaser`)).body;
  check('the teaser form does not offer it', !has(teaser) && !teaser.includes('createRadio'));
  check('the switch starts hidden and not pressed', (await get(`/embed/${on.id}`)).body.includes('aria-pressed="false"'));
  check('the silence exists only where offered', (await get(`/embed/${on.id}/silence.wav`)).status === 200 && (await get(`/embed/${off.id}/silence.wav`)).status === 404);
  const framed = (await get(`/embed/${on.id}?view=frame`)).body;
  check('a background tab keeps polling only while listening', framed.includes('(document.hidden&&!window.cinderellaListening)'));
  check('off: the stream client is untouched', (await get(`/embed/${off.id}?view=frame`)).body.includes('if(busy||document.hidden||!loaded.length)return;'));

  console.log('\n3. Nothing is stored, and the words');
  for (const [name, script] of [['listen along', LISTEN_SCRIPT], ['the player', PLAYER_SCRIPT]] as const) {
    check(`${name} writes no storage or cookie`, !/localStorage|sessionStorage|document\.cookie|indexedDB/.test(script));
  }
  const keys = Object.keys(PLAYER_STRINGS.en).join();
  check('every string is in both languages', Object.keys(PLAYER_STRINGS.de).join() === keys);
  check(
    'no dash of the forbidden kind in any of them',
    !/[\u2012-\u2015]/.test(JSON.stringify(PLAYER_STRINGS)),
  );
  check('straight edges: nothing round in the player', !/border-radius:(?!0|2px)/.test(PLAYER_CSS));

  console.log('\n4. The console switch, operated');
  const loginPage = await app.inject({ method: 'GET', url: '/login' });
  const cookieOf = (header: unknown, name: string): string =>
    ([] as string[]).concat((header as string | string[] | undefined) ?? []).find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';
  const loginToken = /name="_csrf" value="([^"]+)"/.exec(loginPage.body)?.[1] ?? '';
  const login = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username: 'operator', password: 'verify-listen-password', _csrf: loginToken },
    headers: { cookie: cookieOf(loginPage.headers['set-cookie'], 'cinderella_login_csrf') },
  });
  const cookie = cookieOf(login.headers['set-cookie'], 'cinderella_session');
  const editor = async (): Promise<string> => (await app.inject({ method: 'GET', url: `/embeds/${off.id}`, headers: { cookie } })).body;
  const before = await editor();
  check('the box is offered and unticked', /name="listenAlong"/.test(before) && !/name="listenAlong"[^>]*checked/.test(before));
  const csrf = /name="_csrf" value="([a-f0-9]{64})"/.exec(before)?.[1] ?? '';
  await app.inject({ method: 'POST', url: `/embeds/${off.id}`, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: `_csrf=${csrf}&name=Off&listenAlong=on&m_voice=on` });
  check('ticked and saved, it reads back ticked', /name="listenAlong"[^>]*checked/.test(await editor()));

  await app.close();
  await pg.close();
}

async function main(): Promise<void> {
  setLogLevel('error');
  rules();
  await server();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
