/**
 * Consent talk is not content of the archive (CCB-S6-015, D-280).
 *
 * The real capture handler and the real dialogue engine over PGlite, a full exchange in both
 * languages, with every category switch turned ON. The public set is read at the moment she
 * replies as well as afterwards: the message must not be public even before she has read it.
 *
 *   npx tsx scripts/verify-consent-talk.ts
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { preApproveConsents } from './lib/pre-approved.js';
import { vector } from '@electric-sql/pglite-pgvector';
import { join } from 'node:path';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { setMemberCategory, upsertMessage } from '../src/db/messages.js';
import { insertBotMessage } from '../src/db/bot-messages.js';
import { recordOptIn } from '../src/db/consent.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { ArchiveService, DEFAULT_ARCHIVE, MEMBER_CATEGORIES, REPLY_CATEGORIES } from '../src/archive/settings.js';
import { registerCapture, type CaptureHost, type CaptureHooks } from '../src/capture/handler.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import type { Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';
import { seededPromptRules } from './seeded-rules.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

async function main(): Promise<void> {
  setLogLevel('error');
  process.env['DATABASE_URL'] ??= 'postgres://unused';
  const root = tempDir('cinderella-talk-');
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));
  // Every switch on, so only the rule itself can keep consent talk out.
  await ArchiveService.load(db).then((s) =>
    s.save(
      {
        ...DEFAULT_ARCHIVE,
        publishBotMessages: true,
        categories: Object.fromEntries(REPLY_CATEGORIES.map((c) => [c, true])) as never,
        memberCategories: Object.fromEntries(MEMBER_CATEGORIES.map((c) => [c, true])) as never,
      },
      'v',
    ),
  );

  let nowMs = Date.parse('2026-12-23T12:00:00Z');
  let item = 0;
  const said: string[] = [];
  let hers = 0;
  const leaks: string[] = [];
  const publicRows = async (): Promise<{ text: string }[]> =>
    (await db.query<{ text: string }>('SELECT coalesce(text_body, \'\') AS text FROM published_messages ORDER BY sent_at')).rows;
  const consentTexts = new Set<string>();

  const rules = await seededPromptRules();
  const engine = new InteractionEngine({
    capabilities: () => capabilityCatalog([]),
    db,
    settings: () => normalizeInteraction(DEFAULT_INTERACTION),
    send: async (msg, text, meta) => {
      said.push(text);
      // The moment before her reply: the member's message must not be public already.
      if (consentTexts.has(msg.text)) for (const r of await publicRows()) if (r.text === msg.text) leaks.push(r.text);
      item += 1;
      // Without a parent on purpose: the rule may not depend on the pairing.
      await insertBotMessage(db, {
        groupId: 1, groupMsgId: item, sharedMsgId: null, senderMemberId: 'bot', senderDisplayName: 'CIND3R3LLA',
        sentAt: new Date(nowMs).toISOString(), text, category: meta?.category ?? 'consent', lang: 'en',
        searchBody: text, mentions: [], rawJson: {},
      });
      hers = item;
      return { itemId: item, sharedId: null };
    },
    now: () => nowMs,
    random: () => 0,
    personalize: () => Promise.resolve(null),
    rules: () => rules,
    runTx: async (fn: (q: Queryable) => Promise<unknown>) => fn(db),
  } as unknown as InteractionDeps);

  const hooks: CaptureHooks = {
    onMessage: async (msg) => {
      await upsertMessage(db, {
        groupId: msg.groupId, groupMsgId: msg.itemId, sharedMsgId: null, senderMemberId: msg.senderMemberId,
        senderDisplayName: msg.senderDisplayName, sentAt: msg.sentAt, type: msg.type, textBody: msg.text,
        linksText: null, rawJson: {}, memberCategory: msg.holdAs ?? null,
      });
    },
    onInteraction: (msg) => engine.handle(msg),
    onInstruction: (msg, category) => setMemberCategory(db, msg.groupId, msg.itemId, category ?? engine.lastHandledCategory()),
    mayBeConsent: (msg) => engine.mayBeConsent(msg),
    onRelease: (msg) => setMemberCategory(db, msg.groupId, msg.itemId, null),
    isAddressed: (msg) => engine.isExplicitAddress(msg),
  };
  const listeners = new Map<string, (ev: unknown) => Promise<void>>();
  const host = { chat: { on: (name: string, fn: (ev: unknown) => Promise<void>) => void listeners.set(name, fn) }, fileReceiver: {} } as unknown as CaptureHost;
  registerCapture(host, { groupName: 'demo' } as never, hooks);
  /** `answers`: it replies to her last message, as an answer does since CCB-S6-050. */
  const say = async (text: string, member: string, answers = false): Promise<void> => {
    nowMs += 20_000;
    item += 1;
    await listeners.get('newChatItems')?.({
      chatItems: [{
        chatInfo: { type: 'group', groupInfo: { groupId: 1, localDisplayName: 'demo', groupProfile: { displayName: 'demo' } } },
        chatItem: {
          chatDir: { type: 'groupRcv', groupMember: { groupMemberId: 7, memberId: member, localDisplayName: member, memberProfile: { displayName: member }, memberRole: 'member' } },
          meta: { itemId: item, itemTs: new Date(nowMs).toISOString(), itemText: text },
          content: { type: 'rcvMsgContent', msgContent: { type: 'text', text } },
          ...(answers ? { quotedItem: { chatDir: { type: 'groupSnd' }, itemId: hers, sentAt: '', content: { type: 'text', text: said.at(-1) } } } : {}),
        },
      }],
    });
  };

  const walks: [string, string, string[]][] = [
    ['en', 'walker-en-hide', ['cinderella publish me', 'yes', 'cinderella unpublish me', 'yes', 'hide', 'cinderella restore my words', 'yes']],
    ['en', 'walker-en-delete', ['cinderella publish me', 'yes', 'cinderella unpublish me', 'yes', 'delete', 'delete']],
    ['en', 'walker-en-no', ['cinderella publish me', 'no']],
    ['de', 'walker-de-hide', ['cinderella veröffentliche mich', 'ja', 'cinderella widerrufe meine zustimmung', 'ja', 'verbergen', 'cinderella hole meine worte zurück', 'ja']],
    ['de', 'walker-de-no', ['cinderella veröffentliche mich', 'nein']],
  ];
  // Opted in already, so that their requests would be public if nothing kept them out.
  for (const [, member] of walks) await recordOptIn(db, member, '2026-07-01T00:00:00Z');
  await recordOptIn(db, 'walker-slash', '2026-07-01T00:00:00Z');

  console.log('\n1. A full exchange, both languages');
  for (const [, member, steps] of walks) {
    for (const step of steps) {
      consentTexts.add(step);
      await say(step, member, !step.startsWith('cinderella'));
    }
  }
  // The same answers said to nobody. They do nothing, and they are no posts either.
  for (const [member, ask, yes] of [['walker-en-loose', 'cinderella publish me', 'yes'], ['walker-de-loose', 'cinderella veröffentliche mich', 'ja']] as const) {
    await recordOptIn(db, member, '2026-07-01T00:00:00Z');
    for (const step of [ask, yes]) await say(step, member);
  }
  await say('/publish', 'walker-slash');
  consentTexts.add('/publish');
  check('she answered the exchanges', said.length >= 14, String(said.length));
  check('nothing of it was public even before she answered', leaks.length === 0, leaks.join(' | '));
  let shown = await publicRows();
  check('and nothing of it is public afterwards', shown.length === 0, shown.map((r) => r.text.slice(0, 40)).join(' | '));

  console.log('\n2. Ordinary words stay');
  await recordOptIn(db, 'talker', '2026-07-01T00:00:00Z');
  await say('yes', 'talker');
  await say('I will publish the photos later', 'talker');
  await say('ja', 'talker');
  shown = await publicRows();
  check('an ordinary "yes" and "ja" are posts', shown.filter((r) => r.text === 'yes' || r.text === 'ja').length === 2);
  check('so is a sentence that only sounds like it', shown.some((r) => r.text === 'I will publish the photos later'), shown.map((r) => r.text).join(' | '));

  console.log('\n3. Stream, search and feed');
  const cfg = { botDisplayName: 'Cinderella', simplexDbPrefix: './x', simplexFilesFolder: './x', groupName: 'demo', mediaRoot: root, musicRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error' } as Config;
  registerNav();
  const app = buildServer({ db, adminCfg: { adminPort: 0, adminUsername: 'operator', adminPasswordHash: 'x', sessionSecret: 'verify-talk-session-secret-0123456789', publicOrigin: 'https://archive.example.test', rpId: 'archive.example.test', webauthnOrigin: 'https://archive.example.test', rpName: 'C' }, cfg, settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), mediaRoot: root, plugins: PluginService.withDefaults(db), registerViews: registerAdminViews });
  await app.ready();
  const inst = await createEmbedInstance(db, 'S', { ...DEFAULT_EMBED_SETTINGS, groupIds: [1] });
  const telling = /publish me|veröffentliche mich|widerrufe|words into the light|ans Licht|unpublish|restore my|>\/publish/i;
  for (const [name, url] of [['stream', ''], ['search', '?q=publish'], ['feed', '/feed.xml'], ['sitemap', '/sitemap.xml']] as const) {
    const body = (await app.inject({ method: 'GET', url: `/embed/${inst.id}${url}` })).body;
    const cards = url === '?q=publish' ? body.replace(/value="publish"/g, '') : body;
    check(`${name}: none of it`, !telling.test(cards.replace('I will publish the photos later', '').replace(/<script[\s\S]*?<\/script>/g, '')));
  }

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
