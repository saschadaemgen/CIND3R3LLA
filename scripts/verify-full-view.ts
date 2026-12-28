/**
 * A picture or video opens in the full view (CCB-S6-025, D-286).
 *
 * Real server, PGlite, real files that went through the real strip. What is proven here:
 * the view document and the item read answer for a public item and 404 for everything
 * else, neighbours included; "Metadata removed" stands only where the public file is the
 * cleaned copy; the message reader both documents share takes exactly the contract's shapes
 * and nothing with an address in it; and neither script touches a cookie or any storage.
 *
 * WHAT THIS CANNOT SEE. It reads markup and runs the message reader; it does not run the two
 * documents in a browser. That a message from somebody other than the parent does nothing,
 * that every way of closing sends Closing and then Closed, the fallback, and that no cookie
 * or storage exists after a whole session are proven in a real browser by
 * `npm run verify:full-view-browser`. What it LOOKS like is seen only by looking.
 *
 *   npx tsx scripts/verify-full-view.ts
 */

import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildStage, DEMO, BOB, EXIF_SECRET } from './lib/full-view-stage.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { recordOptOut } from '../src/db/consent.js';
import { DEFAULT_ARCHIVE } from '../src/archive/settings.js';
import {
  MSG_CORE,
  OPENER_CSS,
  OPENER_SCRIPT,
  VIEW_CSS,
  VIEW_SCRIPT,
  VIEW_WORDS,
} from '../src/web/front/full-view-client.js';
import { VIEW_TOKEN, viewMessageId, viewToken } from '../src/web/front/full-view.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

interface Item {
  item: string;
  kind: string;
  src: string;
  poster: string | null;
  w: number;
  h: number;
  avatar: string | null;
  cleaned: boolean;
  format: string;
  download: { href: string; name: string } | null;
  share: string;
  prev: string | null;
  next: string | null;
  reactions: { r: string; n: number }[];
}

const ITEM_KEYS = [
  'item', 'kind', 'src', 'poster', 'w', 'h', 'alt', 'say', 'foot', 'name', 'initial', 'avatar', 'bot',
  'time', 'timeText', 'reactions', 'cleaned', 'format', 'download', 'share', 'show', 'channel', 'group', 'link', 'prev', 'next',
].sort();

async function main(): Promise<void> {
  const ORIGIN = 'https://archive.example.test';
  const stage = await buildStage({ origin: ORIGIN });
  const { app, db, ids } = stage;
  const get = (url: string) => app.inject({ method: 'GET', url });
  const tok = (name: keyof typeof ids): string => viewToken(ids[name]);
  const read = async (instance: string, token: string, query = ''): Promise<Item | null> => {
    const res = await get(`/embed/${instance}/view/${token}${query}`);
    return res.statusCode === 200 ? (JSON.parse(res.body) as Item) : null;
  };
  const status = async (url: string): Promise<number> => (await get(url)).statusCode;

  /* ══ 1. The view document ═════════════════════════════════════════════════ */

  console.log('\n1. The view document');
  const waiting = await get(`/embed/${stage.open}?view=lightbox`);
  const csp = String(waiting.headers['content-security-policy'] ?? '');
  check('the stream address with ?view=lightbox answers with the view', waiting.statusCode === 200 && waiting.body.includes('id="lbFrame"'));
  check('it waits: the dialog is in the document and hidden', /<div class="lb" id="lb"[^>]* hidden>/.test(waiting.body));
  check(
    'transparent, and transparent on a light and on a dark host',
    waiting.body.includes('<meta name="color-scheme" content="light dark"') && /html,body\{[^}]*background:transparent/.test(waiting.body),
  );
  check('it lists nothing: no post is in it', !waiting.body.includes('class="item') && !/\/media\/\d/.test(waiting.body));
  check(
    'its policy is the stream\'s and no wider: own origin only, no frames of its own',
    csp.includes("default-src 'none'") && csp.includes("frame-src 'none'") && csp.includes("connect-src 'self'") &&
      csp.includes("img-src 'self'") && csp.includes("media-src 'self'") && /script-src 'nonce-[^' ]+'(;|$)/.test(csp) && /style-src 'nonce-[^' ]+'(;|$)/.test(csp),
    csp,
  );
  check('it may be framed wherever the stream may', csp.includes('frame-ancestors *') && waiting.headers['x-frame-options'] === undefined);
  check('no cookie is set, nothing is cached, not indexed', waiting.headers['set-cookie'] === undefined && waiting.headers['cache-control'] === 'no-store' && waiting.headers['x-robots-tag'] === 'noindex');
  const streamCsp = String((await get(`/embed/${stage.open}?view=frame`)).headers['content-security-policy'] ?? '');
  check('the stream page may frame its own view document and nobody else', /frame-src 'self'( https:\/\/www\.youtube-nocookie\.com)?(;|$)/.test(streamCsp), streamCsp);
  const direct = await get(`/embed/${stage.open}?view=lightbox&item=${tok('portrait')}`);
  check('with &item= it carries that item to open by itself', direct.statusCode === 200 && direct.body.includes(`"item":"${tok('portrait')}"`));
  check('CONTROL: the waiting view carries none', waiting.body.includes('"direct":null'));
  check('&item= of a post that is not public: 404', (await status(`/embed/${stage.open}?view=lightbox&item=${tok('silent')}`)) === 404);
  check('&item= of another group on a limited instance: 404', (await status(`/embed/${stage.limited}?view=lightbox&item=${tok('foreign')}`)) === 404);
  check('CONTROL: the same item on the unlimited instance: 200', (await status(`/embed/${stage.open}?view=lightbox&item=${tok('foreign')}`)) === 200);
  check('&item= that is no token: 404', (await status(`/embed/${stage.open}?view=lightbox&item=..%2F..%2Fetc`)) === 404);
  check('an instance that does not exist: 404', (await status('/embed/nonexistent00?view=lightbox')) === 404);
  check('German words where the stream is German', (await get(`/embed/${stage.open}?view=lightbox&lang=de`)).body.includes(VIEW_WORDS.de.close));

  /* ══ 2. One item ══════════════════════════════════════════════════════════ */

  console.log('\n2. The item read');
  const first = await get(`/embed/${stage.open}/view/${tok('portrait')}`);
  const portrait = JSON.parse(first.body) as Item;
  check('a public picture answers', first.statusCode === 200 && portrait.item === tok('portrait') && portrait.kind === 'picture');
  check('exactly the fields the view uses', JSON.stringify(Object.keys(portrait).sort()) === JSON.stringify(ITEM_KEYS), Object.keys(portrait).sort().join());
  check('as data, never cached, never sniffed', String(first.headers['content-type']).startsWith('application/json') && first.headers['cache-control'] === 'no-store' && first.headers['x-content-type-options'] === 'nosniff' && first.headers['set-cookie'] === undefined);
  const base = `${ORIGIN}/embed/${stage.open}/`;
  const upright = (await read(stage.open, tok('upright'))) as Item;
  const addresses = [portrait.src, portrait.avatar, portrait.download?.href, upright.src, upright.poster].filter((a): a is string => typeof a === 'string');
  check('every address in it is the instance\'s own', addresses.length === 5 && addresses.every((a) => a.startsWith(base)), addresses.join(' '));
  check('the reaction totals are the row\'s', JSON.stringify(portrait.reactions) === JSON.stringify([{ r: '❤️', n: 2 }, { r: '🚀', n: 1 }]) || portrait.reactions.reduce((n, r) => n + r.n, 0) === 3, JSON.stringify(portrait.reactions));
  const kinds: [keyof typeof ids, string][] = [['wide', 'picture'], ['square', 'picture'], ['animated', 'animated'], ['video', 'video'], ['upright', 'video'], ['cover', 'cover'], ['uncleaned', 'picture']];
  for (const [name, kind] of kinds) {
    const it = await read(stage.open, tok(name));
    check(`${name}: opens as ${kind}`, it?.kind === kind, String(it?.kind));
  }
  check('a video has its preview to fly with', upright.poster !== null && upright.poster.includes('part=preview'));
  console.log('   what does not open:');
  for (const name of ['text', 'voice', 'file', 'link'] as const) {
    check(`${name}: 404`, (await status(`/embed/${stage.open}/view/${tok(name)}`)) === 404);
  }
  check('a post whose member never agreed: 404', (await status(`/embed/${stage.open}/view/${tok('silent')}`)) === 404);
  check('a post that does not exist: 404', (await status(`/embed/${stage.open}/view/m999999`)) === 404);
  for (const bad of ['m0', 'm-1', 'x', '2', 'm2.jpg', 'm2%2F..', `m${'1'.repeat(64)}`, 'M2']) {
    check(`"${bad.length > 20 ? 'a 65 character token' : bad}" is no item: 404`, (await status(`/embed/${stage.open}/view/${bad}`)) === 404);
  }
  check('another group on a limited instance: 404', (await status(`/embed/${stage.limited}/view/${tok('foreign')}`)) === 404);
  check('CONTROL: the same on the unlimited instance: 200', (await status(`/embed/${stage.open}/view/${tok('foreign')}`)) === 200);
  check('another group\'s song cover on a limited instance: 404', (await status(`/embed/${stage.limited}/view/${tok('foreignCover')}`)) === 404);
  check('CONTROL: the unlimited instance opens it', (await status(`/embed/${stage.open}/view/${tok('foreignCover')}`)) === 200);
  check('CONTROL: the limited instance answers for its own group', (await status(`/embed/${stage.limited}/view/${tok('portrait')}`)) === 200);

  console.log('   the neighbours:');
  const walk = async (instance: string, start: string, dir: 'prev' | 'next', query = ''): Promise<string[]> => {
    const seen = [start];
    let at = await read(instance, start, query);
    while (at && at[dir] !== null && seen.length < 40) {
      seen.push(at[dir]);
      at = await read(instance, at[dir], query);
    }
    return seen;
  };
  const order = (names: (keyof typeof ids)[]): string => names.map(tok).join(' ');
  const limitedDown = await walk(stage.limited, tok('uncleaned'), 'next');
  check(
    'Next walks the stream\'s pictures and videos in stream order, and stops at the end',
    limitedDown.join(' ') === order(['uncleaned', 'cover', 'upright', 'video', 'animated', 'square', 'wide', 'portrait']),
    limitedDown.join(' '),
  );
  const limitedUp = await walk(stage.limited, tok('portrait'), 'prev');
  check('Previous walks it back, and stops at the top', limitedUp.join(' ') === [...limitedDown].reverse().join(' '), limitedUp.join(' '));
  check('no neighbour on the limited instance is of another group or unpublished', !limitedDown.includes(tok('foreign')) && !limitedDown.includes(tok('silent')));
  const openDown = await walk(stage.open, tok('uncleaned'), 'next');
  check('CONTROL: the unlimited instance does walk through the other group', openDown.includes(tok('foreign')) && !openDown.includes(tok('silent')), openDown.join(' '));
  check('every neighbour named answers itself', (await Promise.all(openDown.map((t) => status(`/embed/${stage.open}/view/${t}`)))).every((s) => s === 200));
  const onlyVideos = await walk(stage.open, tok('upright'), 'next', '?type=video');
  check('under the visitor\'s filter the neighbours are the filtered stream\'s', onlyVideos.join(' ') === order(['upright', 'video']), onlyVideos.join(' '));
  const noVideo = await createEmbedInstance(db, 'No video', { ...DEFAULT_EMBED_SETTINGS, media: { ...DEFAULT_EMBED_SETTINGS.media, video: false }, groupIds: [DEMO] });
  check('an instance that shows no videos opens none', (await status(`/embed/${noVideo.id}/view/${tok('video')}`)) === 404);
  const withoutVideos = await walk(noVideo.id, tok('uncleaned'), 'next');
  check('and none is a neighbour there', !withoutVideos.includes(tok('video')) && !withoutVideos.includes(tok('upright')) && withoutVideos.includes(tok('portrait')), withoutVideos.join(' '));

  /* ══ 3. "Metadata removed" ════════════════════════════════════════════════ */

  console.log('\n3. "Metadata removed" stands only where it is true');
  const label = async (name: keyof typeof ids): Promise<boolean | undefined> => (await read(stage.open, tok(name)))?.cleaned;
  for (const name of ['portrait', 'wide', 'square', 'animated'] as const) check(`${name}: the public file is the cleaned copy, labelled`, (await label(name)) === true);
  await db.query(`UPDATE messages SET media_strip_skipped = 'withheld for this check', media_derived_path = NULL WHERE id = $1`, [ids.uncleaned]);
  check('a picture without a cleaned copy does not open at all (D-298)', (await status(`/embed/${stage.open}/view/${tok('uncleaned')}`)) === 404);
  await db.query(`UPDATE messages SET media_strip_skipped = NULL, media_derived_path = media_path WHERE id = $1`, [ids.uncleaned]);
  check('a video: the public file is the cleaned copy since D-288, labelled', (await label('video')) === true && (await label('upright')) === true);
  check('a song cover: no label', (await label('cover')) === false);
  const served = await get(portrait.src.replace(ORIGIN, ''));
  check('what the label says is so: the public picture no longer holds what was written into it', served.statusCode === 200 && !served.rawPayload.includes(Buffer.from(EXIF_SECRET)));
  const stored = await db.query<{ p: string }>('SELECT media_path AS p FROM messages WHERE id = $1', [ids.portrait]);
  check('CONTROL: the file that came in did hold it', readFileSync(join(stage.mediaRoot, stored.rows[0]?.p ?? '')).includes(Buffer.from(EXIF_SECRET)));
  // The switch that hid this label is gone (CCB-S6-035, D-300): files are cleaned whatever it
  // held, so a deployment that had stored it as off must show the label too.
  await stage.archive.save({ ...stage.archive.get(), stripMediaMetadata: false }, 'verify');
  check('a stored "Strip metadata: off" from before is read as on: the label cannot be hidden any more', stage.archive.get().stripMediaMetadata === DEFAULT_ARCHIVE.stripMediaMetadata && DEFAULT_ARCHIVE.stripMediaMetadata);
  check('and the label stands', (await Promise.all((['portrait', 'wide', 'square', 'animated'] as const).map(label))).every((c) => c === true));
  check('Download where the instance allows it', portrait.download !== null && portrait.download.href.startsWith(base));
  check('and not where it does not', (await read(stage.plain, tok('portrait')))?.download === null);
  check('Share is the stream\'s own panel for that post', portrait.share.includes('share-panel') && portrait.share.includes(`/m/${String(ids.portrait)}`));
  check('and absent where the instance has sharing off', (await read(stage.plain, tok('portrait')))?.share === '');

  /* ══ 4. What the stream marks ═════════════════════════════════════════════ */

  console.log('\n4. What the stream marks as opening');
  const page = (await get(`/embed/${stage.limited}?view=frame`)).body;
  const marked = [...new Set([...page.matchAll(/data-view="(m\d+)"/g)].map((m) => m[1] ?? ''))].sort();
  check(
    'pictures, the animated picture, the song cover and videos, and nothing else',
    marked.join(' ') === (['portrait', 'wide', 'square', 'animated', 'video', 'upright', 'cover', 'uncleaned'] as const).map(tok).sort().join(' '),
    marked.join(' '),
  );
  check('without scripts a picture is still a link to its file', new RegExp(`<a[^>]*href="[^"]*/media/${String(ids.portrait)}"[^>]*data-view="${tok('portrait')}"`).test(page) || new RegExp(`<a[^>]*data-view="${tok('portrait')}"[^>]*href="[^"]*/media/${String(ids.portrait)}"`).test(page));
  check('without scripts a video still has its own controls', new RegExp(`<video[^>]*controls[^>]*data-view="${tok('video')}"`).test(page) || new RegExp(`<video[^>]*data-view="${tok('video')}"[^>]*controls`).test(page));
  check('the opener is part of the page, once', page.split('cinderellaEmbedLightboxWarm').length === 2);
  check('a token names a post and carries no address', marked.every((t) => VIEW_TOKEN.test(t) && viewMessageId(t) !== null) && viewMessageId('m2/../3') === null && viewMessageId('m02') === null);

  /* ══ 5. The messages ══════════════════════════════════════════════════════ */

  console.log('\n5. The message reader both documents share');
  const core = vm.runInNewContext(`${MSG_CORE}; ({ read: read })`) as { read: (d: unknown, shapes: Record<string, string>) => unknown };
  const table = (script: string, name: string): Record<string, string> => {
    const m = new RegExp(`var ${name}=(\\{[^}]*\\})`).exec(script);
    return m ? (vm.runInNewContext(`(${m[1] ?? '{}'})`) as Record<string, string>) : {};
  };
  const VIEW_IN = table(VIEW_SCRIPT, 'IN');
  const FROM_HOST = table(OPENER_SCRIPT, 'FROM_HOST');
  const FROM_VIEW = table(OPENER_SCRIPT, 'FROM_VIEW');
  check('the view reads exactly messages 12, 13 and 14', JSON.stringify(VIEW_IN) === JSON.stringify({ cinderellaLightboxShow: 'r', cinderellaLightboxAt: 'n', cinderellaLightboxClose: 't' }));
  check('the stream reads exactly messages 4 to 7 from its host', JSON.stringify(FROM_HOST) === JSON.stringify({ cinderellaEmbedLightboxOpened: 't', cinderellaEmbedLightboxShown: 'i', cinderellaEmbedLightboxWhere: 'i', cinderellaEmbedLightboxClosed: 'i' }));
  check('and messages 8 to 11 where it is its own host', Object.keys(FROM_VIEW).sort().join() === ['cinderellaLightboxClosed', 'cinderellaLightboxClosing', 'cinderellaLightboxReady', 'cinderellaLightboxShown', 'cinderellaLightboxWhere'].join());
  for (const sent of ['cinderellaEmbedLightboxWarm:true', 'cinderellaEmbedLightbox:{item:t,rect:r}', 'cinderellaEmbedLightboxAt:{item:m.item,rect:where(m.item)}']) {
    check(`the stream sends ${sent.split(':')[0] ?? ''} in the contract's shape`, OPENER_SCRIPT.includes(`{${sent}}`));
  }
  for (const sent of ["say('cinderellaLightboxReady',true)", "say('cinderellaLightboxShown',{item:", "say('cinderellaLightboxWhere',{item:S.item})", "say('cinderellaLightboxClosing',{item:", "say('cinderellaLightboxClosed',{item:"]) {
    check(`the view sends ${/'(\w+)'/.exec(sent)?.[1] ?? ''} in the contract's shape`, VIEW_SCRIPT.includes(sent));
  }
  const rect = { x: 10, y: 20.5, w: 300, h: 200 };
  const good: [string, Record<string, string>, unknown][] = [
    ['Show', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect } }],
    ['At with a place', VIEW_IN, { cinderellaLightboxAt: { item: 'm2', rect } }],
    ['At with no place', VIEW_IN, { cinderellaLightboxAt: { item: 'm2', rect: null } }],
    ['Close', VIEW_IN, { cinderellaLightboxClose: true }],
    ['Opened', FROM_HOST, { cinderellaEmbedLightboxOpened: true }],
    ['Shown', FROM_HOST, { cinderellaEmbedLightboxShown: { item: 'm2' } }],
    ['Where', FROM_HOST, { cinderellaEmbedLightboxWhere: { item: 'a_B-9' } }],
    ['Closed', FROM_HOST, { cinderellaEmbedLightboxClosed: { item: 'm2' } }],
  ];
  for (const [name, shapes, message] of good) check(`CONTROL: ${name} is taken`, core.read(message, shapes) !== null);
  const taken = core.read({ cinderellaLightboxShow: { item: 'm2', rect } }, VIEW_IN) as { item: string; rect: Record<string, number> };
  check('what is taken from it is a token and four numbers, copied', taken.item === 'm2' && JSON.stringify(taken.rect) === JSON.stringify(rect) && taken.rect !== rect);
  const bad: [string, Record<string, string>, unknown][] = [
    ['an address-like field beside the rect', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect, src: 'https://evil.example/x.jpg' } }],
    ['an address-like field inside the rect', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect: { ...rect, url: '//evil.example' } } }],
    ['a second message in the same object', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect }, cinderellaLightboxClose: true }],
    ['a token with a path in it', VIEW_IN, { cinderellaLightboxShow: { item: '../m2', rect } }],
    ['a token that is an address', VIEW_IN, { cinderellaLightboxShow: { item: 'https://evil.example/m2', rect } }],
    ['a token of 65 characters', VIEW_IN, { cinderellaLightboxShow: { item: 'a'.repeat(65), rect } }],
    ['an empty token', VIEW_IN, { cinderellaLightboxShow: { item: '', rect } }],
    ['a token that is a number', VIEW_IN, { cinderellaLightboxShow: { item: 2, rect } }],
    ['a missing number', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect: { x: 1, y: 2, w: 3 } } }],
    ['a number that is text', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect: { ...rect, w: '300' } } }],
    ['a number that is not finite', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect: { ...rect, h: Number.POSITIVE_INFINITY } } }],
    ['a number that is not a number', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect: { ...rect, x: Number.NaN } } }],
    ['a rect that is a list', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect: [1, 2, 3, 4] } }],
    ['Show with no place', VIEW_IN, { cinderellaLightboxShow: { item: 'm2', rect: null } }],
    ['Close that is not true', VIEW_IN, { cinderellaLightboxClose: 1 }],
    ['Close with a body', VIEW_IN, { cinderellaLightboxClose: { item: 'm2' } }],
    ['a name that is not in the contract', VIEW_IN, { cinderellaLightboxOpen: { item: 'm2', rect } }],
    ['a stream message sent to the view', VIEW_IN, { cinderellaEmbedLightboxShown: { item: 'm2' } }],
    ['Shown with an extra field', FROM_HOST, { cinderellaEmbedLightboxShown: { item: 'm2', href: '/x' } }],
    ['Opened that is not true', FROM_HOST, { cinderellaEmbedLightboxOpened: 'true' }],
    ['text', VIEW_IN, 'cinderellaLightboxClose'],
    ['nothing', VIEW_IN, null],
    ['a list', VIEW_IN, [{ cinderellaLightboxClose: true }]],
  ];
  for (const [name, shapes, message] of bad) check(`${name}: not taken`, core.read(message, shapes) === null);
  check('both documents listen to their parent and to nobody else', /if\(!UP\|\|e\.source!==UP\)return;/.test(VIEW_SCRIPT) && OPENER_SCRIPT.includes('if(UP&&e.source===UP){') && OPENER_SCRIPT.includes('if(L.frame&&e.source===L.frame.contentWindow){'));

  /* ══ 6. No storage ════════════════════════════════════════════════════════ */

  console.log('\n6. Nothing is stored, and the scripts are sound');
  const STORAGE = /localStorage|sessionStorage|\.cookie|indexedDB|openDatabase|\bcaches\b|serviceWorker|BroadcastChannel|SharedWorker/;
  check('the view script names no cookie and no storage', !STORAGE.test(VIEW_SCRIPT));
  check('the stream\'s half names none either', !STORAGE.test(OPENER_SCRIPT));
  check('CONTROL: the scan sees one that is there', STORAGE.test(`${VIEW_SCRIPT};localStorage.setItem('s','1')`) && STORAGE.test('document.cookie="a=1"'));
  for (const [name, script] of [['view', VIEW_SCRIPT], ['stream', OPENER_SCRIPT]] as const) {
    let compiled = true;
    try {
      new vm.Script(script);
    } catch {
      compiled = false;
    }
    check(`the ${name} script compiles`, compiled);
    check(`the ${name} script asks no other origin for anything`, !/https?:\/\//.test(script.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')));
  }
  check('no inline style attribute anywhere in the view: the policy would refuse it', !/ style="/.test(waiting.body));
  check('no position counter was built', !/lbCount|lb-count|\d+ \/ \d+<\//.test(waiting.body));
  const copy = [...Object.values(VIEW_WORDS.en), ...Object.values(VIEW_WORDS.de), VIEW_CSS, OPENER_CSS].join('\n');
  check('none of its words carries a dash', !/[\u2012-\u2015]/.test(copy));
  check('the tooltip is the briefing\'s sentence', VIEW_WORDS.en.cleanedTip === 'Location, camera and other hidden file details were removed before this was published.' && VIEW_WORDS.en.cleaned === 'Metadata removed');

  /* ══ 7. Withdrawal ════════════════════════════════════════════════════════ */

  console.log('\n7. A member withdraws');
  check('CONTROL: the member\'s picture answers before', (await status(`/embed/${stage.open}/view/${tok('wide')}`)) === 200);
  await recordOptOut(db, BOB, '2026-09-10T00:00:00Z');
  check('their picture: 404', (await status(`/embed/${stage.open}/view/${tok('wide')}`)) === 404);
  check('their video: 404, and by itself too', (await status(`/embed/${stage.open}/view/${tok('upright')}`)) === 404 && (await status(`/embed/${stage.open}?view=lightbox&item=${tok('upright')}`)) === 404);
  const after = await walk(stage.limited, tok('cover'), 'next');
  check('and no neighbour is theirs', after.join(' ') === order(['cover', 'video', 'animated', 'portrait']), after.join(' '));
  check('CONTROL: another member\'s picture still answers', (await status(`/embed/${stage.open}/view/${tok('portrait')}`)) === 200);

  await stage.close();
  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${String(failures)} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
