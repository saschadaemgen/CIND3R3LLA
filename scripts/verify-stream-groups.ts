/**
 * A stream can show one group (CCB-S6-001).
 *
 * ── WHAT IS PROVEN ───────────────────────────────────────────────────────────
 *
 *  1. `groupIds` keeps whole positive numbers only, and an instance stored before the
 *     field existed reads as empty.
 *  2. An instance without groups shows the same items as before.
 *  3. A filtered instance shows nothing from another group on ANY public route, with the
 *     same requests against an unfiltered instance as the positive control: a sweep that
 *     found nothing on either side would prove nothing.
 *  4. Permalink, card and media of a foreign group's message answer 404, and 200 through
 *     the unfiltered instance. The report form stores nothing, and the derivative
 *     self-heal does no work.
 *  5. Channel announcements stay out of a filtered stream; its announcement block holds
 *     only those delivered into the chosen groups.
 *  6. A withdrawn consent disappears from a filtered instance at once.
 *  7. The console, OPERATED: the checkboxes, the sentence, save, a stored group that no
 *     longer exists, and unticking everything.
 *
 * That the check can go red was shown by removing the filter from single routes in
 * `src/web/front/embed.ts`; section 3 also asserts the detector itself sees the foreign
 * group wherever it is allowed to appear.
 *
 *   npx tsx scripts/verify-stream-groups.ts
 */

import * as argon2 from 'argon2';
import { preApproveConsents } from './lib/pre-approved.js';
import sharp from 'sharp';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { updateMedia, upsertMessage } from '../src/db/messages.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import {
  createEmbedInstance,
  DEFAULT_EMBED_SETTINGS,
  getEmbedInstance,
  normalizeEmbedSettings,
} from '../src/db/embeds.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import { ArchiveService, DEFAULT_ARCHIVE } from '../src/archive/settings.js';
import {
  ensureChannelPublication,
  setChannelPublication,
} from '../src/plugins/channel-bridge/publication.js';
import { refreshCaptureRooms, resetCaptureRooms } from '../src/capture/room-service.js';
import type { AdminConfig, Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const DEMO = 10;
const DEMO_REJOINED = 11;
const FOREIGN = 4;
const OPERATOR = 'operator';
const PASSWORD = 'verify-stream-groups-password';
const MEMBER = 'member-a-0000000000000000';
const LEAVER = 'member-c-0000000000000000';

const cookieOf = (header: unknown, name: string): string => {
  const list = Array.isArray(header) ? header.map(String) : [String(header)];
  return list.find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';
};

async function main(): Promise<void> {
  setLogLevel('error');
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return {
        rows: res.rows as never[],
        rowCount: (res.affectedRows ?? res.rows.length) as number,
      };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));

  /* ══ 1. The setting ═══════════════════════════════════════════════════════ */

  console.log('\n1. The setting keeps whole positive numbers only');
  const norm = normalizeEmbedSettings({ groupIds: [10, '4', 0, -3, 2.5, 'x', '1e3', null, 10] });
  check(
    'invalid ids dropped, duplicates merged',
    JSON.stringify(norm.groupIds) === '[4,10]',
    JSON.stringify(norm.groupIds),
  );
  check('not an array is empty', normalizeEmbedSettings({ groupIds: '10' }).groupIds.length === 0);
  check(
    'an instance stored before the field reads empty',
    normalizeEmbedSettings({}).groupIds.length === 0,
  );

  /* ── seed ─────────────────────────────────────────────────────────────── */

  const mediaRoot = mkdtempSync(join(tmpdir(), 'cinderella-stream-groups-'));
  const jpeg = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#336699' } })
    .jpeg()
    .toBuffer();
  const writeMedia = (rel: string): void => {
    const p = join(mediaRoot, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, jpeg);
  };

  await recordOptIn(db, MEMBER, '2026-07-01T00:00:00Z');
  await recordOptIn(db, LEAVER, '2026-07-01T00:00:00Z');

  let seq = 100;
  const post = async (
    groupId: number,
    type: 'text' | 'image',
    text: string,
    day: number,
    opts: { member?: string; derivative?: boolean } = {},
  ): Promise<number> => {
    seq += 1;
    const id = await upsertMessage(db, {
      groupId,
      groupMsgId: seq,
      sharedMsgId: null,
      senderMemberId: opts.member ?? MEMBER,
      senderDisplayName: 'Ada',
      sentAt: `2026-08-${String(day).padStart(2, '0')}T12:00:00Z`,
      type,
      textBody: text,
      linksText: null,
      rawJson: {},
    });
    if (type === 'image') {
      const rel = `2026/08/${String(seq)}.jpg`;
      writeMedia(rel);
      await updateMedia(db, groupId, seq, {
        mediaPath: rel,
        mediaMime: 'image/jpeg',
        mediaSize: jpeg.length,
      });
      if (opts.derivative !== false) {
        writeMedia(`derived/${rel}`);
        await db.query('UPDATE messages SET media_derived_path = $2 WHERE id = $1', [
          id,
          `derived/${rel}`,
        ]);
      }
    }
    return id;
  };

  // The demo group is OLDER than everything foreign, so anything that ignores the filter
  // would pick a foreign row first: newest item, preview image, lastmod.
  const aText = await post(DEMO, 'text', 'ALPHA text in the demo chat', 2);
  const aImage = await post(DEMO, 'image', 'ALPHA picture', 3);
  const aLeaver = await post(DEMO, 'text', 'ALPHA from the member who withdraws', 4, {
    member: LEAVER,
  });
  const aRejoin = await post(DEMO_REJOINED, 'text', 'ALPHA after the rejoin', 5);
  const bText = await post(FOREIGN, 'text', 'BRAVO text in the other group', 20);
  const bImage = await post(FOREIGN, 'image', 'BRAVO picture', 21);
  const bUnstripped = await post(FOREIGN, 'image', 'BRAVO unstripped picture', 22, {
    derivative: false,
  });

  // Channel announcements, published AND admitted to the stream, one into each group.
  await (
    await ArchiveService.load(db)
  ).save(
    { ...DEFAULT_ARCHIVE, categories: { ...DEFAULT_ARCHIVE.categories, bridge: true } },
    'verify',
  );
  const announce = async (
    groupId: number,
    channel: string,
    text: string,
    day: number,
  ): Promise<number> => {
    const key = `link:${channel}`;
    await ensureChannelPublication(db, key, channel);
    await setChannelPublication(db, key, { publish: true }, 'verify');
    seq += 1;
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO messages
         (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type,
          text_body, raw_json, is_bot, bot_category, bot_lang, search_body, mentions_scanned,
          bridge_channel_key, bridge_channel_name)
       VALUES ($1, $2, 'bot-member-id', 'CIND3R3LLA', $3, 'text', $4, '{}'::jsonb,
               TRUE, 'bridge', 'en', $4, TRUE, $5, $6)
       RETURNING id`,
      [groupId, seq, `2026-08-${String(day).padStart(2, '0')}T12:00:00Z`, text, key, channel],
    );
    return Number(rows[0]?.id);
  };
  const aNews = await announce(DEMO, 'DemoCrier', 'ALPHANEWS announcement in the demo chat', 6);
  const bNews = await announce(FOREIGN, 'OtherCrier', 'BRAVONEWS announcement elsewhere', 23);

  /* ── server ───────────────────────────────────────────────────────────── */

  const adminCfg: AdminConfig = {
    adminPort: 0,
    adminUsername: OPERATOR,
    adminPasswordHash: await argon2.hash(PASSWORD),
    sessionSecret: 'verify-stream-groups-session-secret-0123456789',
    publicOrigin: 'https://archive.example.test',
    rpId: 'archive.example.test',
    webauthnOrigin: 'https://archive.example.test',
    rpName: 'Cinderella',
  };
  const cfg: Config = {
    botDisplayName: 'Cinderella',
    simplexDbPrefix: './state/simplex/cinderella',
    simplexFilesFolder: './state/files',
    groupName: 'test',
    mediaRoot,
    avatarPath: '',
    databaseUrl: 'postgres://x',
    logLevel: 'error',
  };
  const settings = await SettingsService.load(db, cfg.logLevel);
  const security = await SecurityService.load(db);
  registerNav();
  const app = buildServer({
    db,
    adminCfg,
    cfg,
    settings,
    security,
    mediaRoot,
    plugins: PluginService.withDefaults(db),
    registerViews: registerAdminViews,
  });
  await app.ready();

  // `autoImage` off, so the preview image is the newest published picture and therefore
  // something the group filter has to govern.
  const base = {
    ...DEFAULT_EMBED_SETTINGS,
    seo: {
      ...DEFAULT_EMBED_SETTINGS.seo,
      og: { ...DEFAULT_EMBED_SETTINGS.seo.og, autoImage: false },
    },
  };
  const open = await createEmbedInstance(db, 'Everything', base);
  // Stored the way it was before this briefing: no `groupIds` key at all.
  await db.query(`UPDATE embed_instances SET settings = settings - 'groupIds' WHERE id = $1`, [
    open.id,
  ]);
  const demo = await createEmbedInstance(db, 'Demo chat', {
    ...base,
    groupIds: [DEMO, DEMO_REJOINED],
  });

  const get = (url: string) => app.inject({ method: 'GET', url });
  const cursorOf = (sentAt: string, id: number): string =>
    Buffer.from(`${sentAt}|${String(id)}`, 'utf8').toString('base64url');
  const bottom = cursorOf('2026-08-01 00:00:00+00', 1);
  const top = cursorOf('2026-08-04 12:00:00+00', aLeaver);

  /** Every GET route that returns a list or a document about the stream. */
  const listRoutes = [
    '',
    '?type=image',
    '?q=picture',
    '?since=2026-08-01',
    '/channels',
    '/state',
    `/state?cursor=${bottom}&top=${cursorOf('2026-08-30 00:00:00+00', 999999)}`,
    '/page',
    `/page?dir=newer&cursor=${bottom}`,
    '/sitemap.xml',
    '/feed.xml',
    `/m/${String(aText)}`,
    `/card/${String(aText)}`,
    // The full view (CCB-S6-025): one item's data, and the view document opened by itself.
    `/view/m${String(aImage)}`,
    `?view=lightbox&item=m${String(aImage)}`,
    // The slideshow (CCB-S6-027): where it begins, and an item's neighbours as it walks them.
    '/slideshow',
    `/view/m${String(aImage)}?show=1`,
  ];
  const foreignIds = [bText, bImage, bUnstripped, bNews];

  /** What of the foreign group a response body carries. Empty means none. */
  const foreignIn = (body: string): string[] => {
    const found: string[] = [];
    if (/BRAVO|OtherCrier/.test(body)) found.push('text');
    for (const id of foreignIds) {
      if (
        new RegExp(
          `(/m/|/media/|/card/|#msg-|data-id="|data-msg-id="|name="msg" value=")${String(id)}(?!\\d)`,
        ).test(body)
      ) {
        found.push(`id ${String(id)}`);
      }
    }
    if (body.startsWith('{')) {
      const data = JSON.parse(body) as { ids?: number[]; prev?: string | null; next?: string | null; first?: string | null };
      for (const id of data.ids ?? []) if (foreignIds.includes(id)) found.push(`listed id ${String(id)}`);
      // The full view's neighbours are tokens: `m` and the post's id.
      for (const t of [data.prev, data.next, data.first]) {
        if (typeof t === 'string' && foreignIds.includes(Number(t.slice(1)))) found.push(`neighbour ${t}`);
      }
    }
    return found;
  };

  /* ══ 2. Without groups ════════════════════════════════════════════════════ */

  console.log('\n2. An instance without groups shows what it showed before');
  const everything = (
    await db.query<{ id: string }>(
      'SELECT id FROM published_message_index WHERE in_stream ORDER BY sent_at DESC, id DESC',
    )
  ).rows.map((r) => Number(r.id));
  const openState = JSON.parse((await get(`/embed/${open.id}/state`)).body) as { ids: number[] };
  check(
    'every published stream item, in order, from both groups',
    JSON.stringify(openState.ids) === JSON.stringify(everything) && everything.length === 9,
    `${openState.ids.join(',')} / ${everything.join(',')}`,
  );

  /* ══ 3. No foreign item on any list route ═════════════════════════════════ */

  console.log('\n3. A filtered instance carries nothing from another group');
  for (const r of listRoutes) {
    const res = await get(`/embed/${demo.id}${r}`);
    const leak = foreignIn(res.body);
    const label = r.replace(/cursor=[^&]+/, 'cursor').replace(/top=[^&]+/, 'top');
    check(
      `filtered ${label || '(page)'}: 200 and clean`,
      res.statusCode === 200 && leak.length === 0,
      `${String(res.statusCode)} ${leak.join(', ')}`,
    );
  }
  // The detector must be able to see: these routes of the unfiltered instance DO carry it.
  for (const r of [
    '',
    '?type=image',
    '?q=picture',
    '/channels',
    '/state',
    '/page',
    '/sitemap.xml',
    '/feed.xml',
  ]) {
    const res = await get(`/embed/${open.id}${r}`);
    check(
      `CONTROL unfiltered ${r || '(page)'}: the foreign group is there`,
      foreignIn(res.body).length > 0,
    );
  }
  const demoState = JSON.parse((await get(`/embed/${demo.id}/state`)).body) as { ids: number[] };
  check(
    'and the demo group itself is all there, both records of it',
    JSON.stringify(demoState.ids) === JSON.stringify([aRejoin, aLeaver, aImage, aText]),
    demoState.ids.join(','),
  );
  const newer = async (id: string): Promise<boolean> =>
    (
      JSON.parse(
        (
          await get(
            `/embed/${id}/state?cursor=${bottom}&top=${cursorOf('2026-08-05 12:00:00+00', aRejoin)}`,
          )
        ).body,
      ) as { hasNewer: boolean }
    ).hasNewer;
  check('a newer foreign post does not wake the filtered poll', (await newer(demo.id)) === false);
  check('CONTROL: it does wake the unfiltered one', (await newer(open.id)) === true);
  const demoPage = (await get(`/embed/${demo.id}`)).body;
  check('the preview image is the demo picture', demoPage.includes(`/media/${String(aImage)}"`));
  const demoFeed = (await get(`/embed/${demo.id}/feed.xml`)).body;
  check(
    'the feed build date is the demo group’s',
    demoFeed.includes('05 Aug 2026'),
    /<lastBuildDate>[^<]+/.exec(demoFeed)?.[0] ?? '',
  );

  /* ══ 4. Single items ══════════════════════════════════════════════════════ */

  console.log('\n4. A foreign message is not one URL away');
  for (const [name, path] of [
    ['permalink', `/m/${String(bText)}`],
    ['card', `/card/${String(bText)}`],
    ['media', `/media/${String(bImage)}`],
    ['announcement permalink', `/m/${String(bNews)}`],
    ['full view item', `/view/m${String(bImage)}`],
    ['full view by itself', `?view=lightbox&item=m${String(bImage)}`],
  ] as const) {
    const filtered = await get(`/embed/${demo.id}${path}`);
    const unfiltered = await get(`/embed/${open.id}${path}`);
    check(
      `${name}: 404 filtered, 200 unfiltered`,
      filtered.statusCode === 404 && unfiltered.statusCode === 200,
      `${String(filtered.statusCode)} / ${String(unfiltered.statusCode)}`,
    );
  }
  for (const [name, path] of [
    ['permalink', `/m/${String(aText)}`],
    ['card', `/card/${String(aText)}`],
    ['media', `/media/${String(aImage)}`],
    ['full view item', `/view/m${String(aImage)}`],
  ] as const) {
    check(
      `CONTROL: the demo ${name} answers 200 filtered`,
      (await get(`/embed/${demo.id}${path}`)).statusCode === 200,
    );
  }

  const derived = async (): Promise<string | null> =>
    (
      await db.query<{ d: string | null }>(
        'SELECT media_derived_path AS d FROM messages WHERE id = $1',
        [bUnstripped],
      )
    ).rows[0]?.d ?? null;
  const heal = await get(`/embed/${demo.id}/media/${String(bUnstripped)}`);
  check(
    'a foreign picture without a derivative: 404 and no work done',
    heal.statusCode === 404 && (await derived()) === null,
  );
  const healed = await get(`/embed/${open.id}/media/${String(bUnstripped)}`);
  check(
    'CONTROL: the unfiltered instance heals and serves it',
    healed.statusCode === 200 && (await derived()) !== null,
  );

  const reportsFor = async (id: number): Promise<number> =>
    Number(
      (
        await db.query<{ n: string }>('SELECT count(*) AS n FROM reports WHERE message_id = $1', [
          id,
        ])
      ).rows[0]?.n,
    );
  const report = (embed: string, msg: number) =>
    app.inject({
      method: 'POST',
      url: `/embed/${embed}/report`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ msg: String(msg), reason: 'spam' }).toString(),
    });
  const refused = await report(demo.id, bText);
  check(
    'report of a foreign message: same confirmation, nothing stored',
    refused.statusCode === 303 && (await reportsFor(bText)) === 0,
  );
  await report(open.id, bText);
  check('CONTROL: the unfiltered instance stores it', (await reportsFor(bText)) === 1);

  /* ══ 5. Announcements ═════════════════════════════════════════════════════ */

  console.log('\n5. Channel announcements have their own block');
  check(
    'not in the filtered stream, although delivered into the demo chat',
    !demoPage.includes('ALPHANEWS') && !demoState.ids.includes(aNews),
  );
  check('CONTROL: it is in the unfiltered stream', openState.ids.includes(aNews));
  const block = (await get(`/embed/${demo.id}/channels`)).body;
  check(
    'the filtered block shows the one delivered into the chosen group',
    block.includes('ALPHANEWS'),
  );
  check(
    'and its permalink resolves',
    (await get(`/embed/${demo.id}/m/${String(aNews)}`)).statusCode === 200,
  );

  /* ══ 6. Withdrawal ════════════════════════════════════════════════════════ */

  console.log('\n6. A withdrawn consent disappears at once');
  check(
    'CONTROL: visible before',
    (await get(`/embed/${demo.id}/m/${String(aLeaver)}`)).statusCode === 200,
  );
  await recordOptOut(db, LEAVER, '2026-08-25T00:00:00Z');
  const after = JSON.parse((await get(`/embed/${demo.id}/state`)).body) as { ids: number[] };
  check(
    'gone from the state poll',
    !after.ids.includes(aLeaver) && after.ids.includes(aText),
    after.ids.join(','),
  );
  check('gone from the page', !(await get(`/embed/${demo.id}`)).body.includes('withdraws'));
  check(
    'gone from the feed',
    !(await get(`/embed/${demo.id}/feed.xml`)).body.includes('withdraws'),
  );
  check('permalink 404', (await get(`/embed/${demo.id}/m/${String(aLeaver)}`)).statusCode === 404);

  /* ══ 7. The console ═══════════════════════════════════════════════════════ */

  console.log('\n7. The console, operated');
  const loginPage = await get('/login');
  const loginToken = /name="_csrf" value="([a-f0-9]{64})"/.exec(loginPage.body)?.[1] ?? '';
  const login = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username: OPERATOR, password: PASSWORD, _csrf: loginToken },
    headers: { cookie: cookieOf(loginPage.headers['set-cookie'], 'cinderella_login_csrf') },
  });
  const session = cookieOf(login.headers['set-cookie'], 'cinderella_session');

  const room = (ids: number[], name: string) => ({ ids, name });
  const fake = [
    room([DEMO, DEMO_REJOINED], 'CIND3R3LLA AI Bot Suite'),
    room([FOREIGN], 'Other group'),
  ];
  resetCaptureRooms();
  await refreshCaptureRooms(
    {
      bots: [{ botProfileId: 1, simplexUserId: 1, displayName: 'CIND3R3LLA' }],
      listGroups: async () =>
        fake.flatMap((r) =>
          r.ids.map((groupId) => ({
            groupId,
            localDisplayName: r.name,
            groupProfile: { displayName: r.name },
            membership: { memberStatus: groupId === DEMO ? 'left' : 'connected' },
          })),
        ),
      // One shared member makes two records one room.
      listMembers: async (_user, groupId) => [{ memberId: groupId === FOREIGN ? 'x' : 'y' }],
    },
    () => true,
    [],
  );

  const fresh = await createEmbedInstance(db, 'Console', base);
  const consolePage = async (id: string): Promise<string> =>
    (await app.inject({ method: 'GET', url: `/embeds/${id}`, headers: { cookie: session } })).body;
  let html = await consolePage(fresh.id);
  const csrf = /name="_csrf" value="([a-f0-9]{64})"/.exec(html)?.[1] ?? '';
  const boxes = (h: string): string[] =>
    [...h.matchAll(/name="groups"\s+value="([^"]+)"\s*(checked)?/g)].map(
      (m) => `${m[1] ?? ''}${m[2] ? '*' : ''}`,
    );
  check(
    'one checkbox per group, carrying every record id',
    JSON.stringify(boxes(html).sort()) === '["10,11","4"]',
    boxes(html).join(' '),
  );
  check(
    'the page says it shows every group',
    html.includes('This stream currently shows every group.'),
  );
  check('and carries the help line', html.includes('Nothing ticked shows every group.'));

  const save = async (id: string, groups: string[]): Promise<number[]> => {
    const form = new URLSearchParams({ _csrf: csrf, name: 'Console', m_text: 'on' });
    for (const g of groups) form.append('groups', g);
    await app.inject({
      method: 'POST',
      url: `/embeds/${id}`,
      headers: { cookie: session, 'content-type': 'application/x-www-form-urlencoded' },
      payload: form.toString(),
    });
    return (await getEmbedInstance(db, id))?.settings.groupIds ?? [-1];
  };
  check(
    'ticking the demo chat stores both its ids',
    JSON.stringify(await save(fresh.id, ['10,11'])) === '[10,11]',
  );
  html = await consolePage(fresh.id);
  check(
    'the page names what the stream shows',
    html.includes('This stream currently shows only: CIND3R3LLA AI Bot Suite.'),
  );
  check('the box stays ticked', boxes(html).includes('10,11*'));
  check(
    'two ticked boxes arrive as a list',
    JSON.stringify(await save(fresh.id, ['10,11', '4'])) === '[4,10,11]',
  );

  await save(fresh.id, ['10']);
  check(
    'a record the instance does not hold is pointed out',
    (await consolePage(fresh.id)).includes('Part of this group is not in the stream yet (id 11)'),
  );

  await save(fresh.id, ['99']);
  html = await consolePage(fresh.id);
  check(
    'a stored group that no longer exists is said on the page',
    html.includes('This group no longer exists on any bot.') && boxes(html).includes('99*'),
    boxes(html).join(' '),
  );
  check(
    'saving the page as it stands keeps it, so nothing widens',
    JSON.stringify(await save(fresh.id, ['99'])) === '[99]',
  );
  check(
    'and that stream is empty rather than everything',
    (JSON.parse((await get(`/embed/${fresh.id}/state`)).body) as { ids: number[] }).ids.length ===
      0,
  );
  resetCaptureRooms();
  check(
    'with no rooms read, a stored group still survives the page',
    boxes(await consolePage(fresh.id)).includes('99*'),
  );
  check('unticking everything stores nothing', (await save(fresh.id, [])).length === 0);

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nPASS' : `\nFAIL (${String(failures)})`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
