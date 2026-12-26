/**
 * The teaser shows everything the stream shows (CCB-S6-014).
 *
 * Renders the same posts in both seamless views over PGlite and compares them post by post, and
 * the scripts behind them. What the teaser may lack is named here; anything else fails.
 *
 *   npx tsx scripts/verify-teaser.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { preApproveConsents } from './lib/pre-approved.js';
import { vector } from '@electric-sql/pglite-pgvector';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { updateMedia, upsertMessage } from '../src/db/messages.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { applyReaction, grantReactionConsent } from '../src/db/reactions.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import { ensureDerivative } from '../src/media/pipeline.js';
import { TEASER_SIZE } from '../src/web/front/seamless.js';
import type { Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

async function main(): Promise<void> {
  setLogLevel('error');
  const root = mkdtempSync(join(tmpdir(), 'cinderella-teaser-'));
  mkdirSync(join(root, 'in'));
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));
  for (const member of ['m', 'other']) {
    await recordOptIn(db, member, '2026-07-01T00:00:00Z');
    await grantReactionConsent(db, member, '2026-07-01T00:00:00Z');
  }

  const inst = await createEmbedInstance(db, 'S', { ...DEFAULT_EMBED_SETTINGS, seamless: true, listenAlong: true, groupIds: [1], share: { ...DEFAULT_EMBED_SETTINGS.share, enabled: true } });

  let seq = 0;
  const gifBytes = await sharp(Buffer.alloc(40 * 80 * 3, 90), { raw: { width: 40, height: 80, channels: 3, pageHeight: 40 } }).gif({ delay: [100, 100] }).toBuffer();
  const post = async (type: 'text' | 'image' | 'video' | 'voice' | 'file' | 'link', text: string | null, file?: [string, string, Buffer], replyTo?: number, member = 'm'): Promise<{ id: number; item: number }> => {
    seq += 1;
    const id = await upsertMessage(db, {
      groupId: 1, groupMsgId: seq, sharedMsgId: null, senderMemberId: member, senderDisplayName: 'Ada',
      sentAt: new Date(Date.parse('2026-08-01T00:00:00Z') + seq * 60_000).toISOString(), type, textBody: text, linksText: null,
      rawJson: { chatItem: { content: { msgContent: { type } }, ...(file ? { file: { fileName: file[0] } } : {}) } },
    });
    if (replyTo !== undefined) await db.query('UPDATE messages SET reply_to_id = $2 WHERE id = $1', [id, replyTo]);
    if (file) {
      writeFileSync(join(root, 'in', `${id}-${file[0]}`), file[2]);
      await updateMedia(db, 1, seq, { mediaPath: `in/${id}-${file[0]}`, mediaMime: file[1], mediaSize: file[2].length });
      if (type === 'image') await ensureDerivative(db, root, id, `in/${id}-${file[0]}`, file[1]);
      else await db.query(`UPDATE messages SET media_strip_skipped = 'no stripper' WHERE id = $1`, [id]);
    }
    return { id, item: seq };
  };
  const old = await post('text', 'an older post that falls out of the newest five');
  const kinds = new Map<string, number>();
  const jpg = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#224466' } }).jpeg().toBuffer();
  kinds.set('animated GIF', (await post('image', null, ['a.gif', 'image/gif', gifBytes])).id);
  kinds.set('picture', (await post('image', null, ['b.jpg', 'image/jpeg', jpg])).id);
  kinds.set('video', (await post('video', null, ['c.mp4', 'video/mp4', Buffer.from('not really')])).id);
  kinds.set('voice message', (await post('voice', null, ['d.mp3', 'audio/mpeg', Buffer.from('not really')])).id);
  const last = await post('text', 'a reply with reactions', undefined, old.id);
  kinds.set('reply with reactions', last.id);
  await applyReaction(db, { groupId: 1, groupMsgId: last.item, memberId: 'other', reaction: '🚀', at: '2026-08-02T00:00:00Z', added: true });
  check('the newest five are one of each kind', kinds.size === TEASER_SIZE);

  const cfg = { botDisplayName: 'Cinderella', simplexDbPrefix: './x', simplexFilesFolder: './x', groupName: 't', mediaRoot: root, musicRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error' } as Config;
  registerNav();
  const app = buildServer({ db, adminCfg: { adminPort: 0, adminUsername: 'operator', adminPasswordHash: 'x', sessionSecret: 'verify-teaser-session-secret-012345678', publicOrigin: 'https://archive.example.test', rpId: 'archive.example.test', webauthnOrigin: 'https://archive.example.test', rpName: 'C' }, cfg, settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), mediaRoot: root, plugins: PluginService.withDefaults(db), registerViews: registerAdminViews });
  await app.ready();
  const get = async (url: string): Promise<string> => (await app.inject({ method: 'GET', url })).body;
  const frame = await get(`/embed/${inst.id}?view=frame`);
  const teaser = await get(`/embed/${inst.id}?view=teaser`);
  const card = (html: string, id: number): string => new RegExp(`<li class="item[^"]*" id="msg-${id}"[\\s\\S]*?</li>\\s*(?=<li class="item|</ul>)`).exec(html)?.[0].replace(/\s+/g, ' ').replace(/data-until="\d+"/g, '').trim() ?? '';

  console.log('\n1. Each post is the same in both views');
  for (const [kind, id] of kinds) {
    const a = card(frame, id);
    check(kind, a !== '' && a === card(teaser, id), a === '' ? 'not found' : '');
  }
  check('the reply line, reactions, share and report are in them', /class="reply-to"/.test(card(teaser, last.id)) && /class="reactions"/.test(card(teaser, last.id)) && /share/.test(card(teaser, last.id)) && /class="report"/.test(card(teaser, last.id)));
  check('the teaser holds five and not the sixth', !teaser.includes(`id="msg-${old.id}"`) && frame.includes(`id="msg-${old.id}"`));

  console.log('\n2. The same scripts behind them');
  const scripts = (html: string): string[] => [...html.matchAll(/<script nonce="[^"]*">([\s\S]*?)<\/script>/g)].map((m) => (m[1] ?? '').trim());
  const have = new Set(scripts(teaser));
  const allowed = [/form\.filters/, /filterui/, /getElementById\('listen'\)/];
  const lacking = scripts(frame).filter((s) => !have.has(s) && !allowed.some((a) => a.test(s.slice(0, 600))));
  // The live client differs only by the "listen along" switch.
  const stream = lacking.filter((s) => !s.includes('cinderellaListening'));
  check('nothing but filters and "listen along" is missing', stream.length === 0, stream.map((s) => s.slice(0, 80)).join(' | '));
  check('the teaser runs the live client, capped', teaser.includes('function tick()') && /id="stream-list"\s+data-limit="5"/.test(teaser));
  check('no filters, no pager, no switch in the teaser', !/<form class="filters"/.test(teaser) && !teaser.includes('class="pager"') && !teaser.includes('id="listen"'));

  console.log('\n3. What an open teaser asks, and gets');
  const state = async (): Promise<{ hash: string; hasNewer: boolean; markers: string[] }> => JSON.parse(await get(`/embed/${inst.id}/state?view=teaser&cursor=${/data-next-cursor="([^"]+)"/.exec(teaser)?.[1]}&top=${/data-cursor="([^"]+)"/.exec(teaser)?.[1]}`)) as { hash: string; hasNewer: boolean; markers: string[] };
  const before = await state();
  await applyReaction(db, { groupId: 1, groupMsgId: last.item, memberId: 'm', reaction: '🚀', at: '2026-08-02T00:00:00Z', added: true });
  const reacted = await state();
  check('a reaction changes what it sees', reacted.hash !== before.hash);
  check('  and the card it then fetches counts two', (await get(`/embed/${inst.id}/card/${last.id}?view=frame`)).includes('data-n=\\"2\\"'));
  const fresh = await post('text', 'arrived while open');
  check('a new post is announced and delivered', (await state()).hasNewer && (await get(`/embed/${inst.id}/page?view=teaser&dir=newer&cursor=${/data-cursor="([^"]+)"/.exec(teaser)?.[1]}`)).includes(`msg-${fresh.id}`));
  await recordOptOut(db, 'm', new Date().toISOString());
  check('a withdrawal empties what it asks about', (await state()).markers.length === 0);

  console.log('\n4. A report from the teaser returns to the teaser');
  await recordOptIn(db, 'm', '2026-07-01T00:00:00Z');
  const sent = await app.inject({ method: 'POST', url: `/embed/${inst.id}/report`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: `msg=${last.id}&reason=spam&view=teaser` });
  check('redirected to the teaser', sent.statusCode === 303 && String(sent.headers['location']).endsWith('?view=teaser&reported=1'), String(sent.headers['location']));
  check('  which says thank you', (await get(`/embed/${inst.id}?view=teaser&reported=1`)).includes('class="report-ok"'));

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
