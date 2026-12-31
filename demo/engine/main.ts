/**
 * The panel itself, running in the visitor's browser: the REAL server with the REAL pages, over a
 * sample database in the tab's memory. `answer` is its one door. The same code draws the pages in
 * advance when the demo is built, so what lies on the web server and what a click answers cannot
 * drift apart.
 */

import './env.js';
import { ArchiveService } from '../../src/archive/settings.js';
import type { AdminConfig, Config } from '../../src/config.js';
import { withTransaction } from '../../src/db/pool.js';
import { AiRuntimeService } from '../../src/interaction/ai-runtime.js';
import { ClaudeThinker, setClaude } from '../../src/interaction/claude/service.js';
import { PromptRuleService, setPromptRuleService } from '../../src/interaction/prompt-rule-service.js';
import { InteractionService } from '../../src/interaction/settings.js';
import { Embedder } from '../../src/knowledge/embed.js';
import { KnowledgeService, setKnowledgeService } from '../../src/knowledge/service.js';
import { setLogLevel } from '../../src/log.js';
import { ModerationService, setModerationService } from '../../src/moderation/service.js';
import { WebSearchService, setWebSearchService } from '../../src/plugins/web-search/service.js';
import { PluginService } from '../../src/plugins/service.js';
import { BotPersonalityService, setBotPersonalityService } from '../../src/profiles/bot-personality.js';
import { startQueue } from '../../src/queue/index.js';
import { SecurityService } from '../../src/security/settings.js';
import { SettingsService } from '../../src/settings/service.js';
import { buildServer } from '../../src/web/server.js';
import { SessionStore, SESSION_COOKIE } from '../../src/web/session.js';
import { registerAdminViews } from '../../src/web/views/index.js';
import { ORIGIN, ROOT } from '../sample/world.js';
import { playCore } from './core.js';
import { db, open, type Snapshot } from './database.js';
import { finish, type Finished, type Finisher } from './finish.js';
import { ownFile, unknown } from './internet.js';
import { giveJobsTheirNeeds } from './jobs.js';
import { fillMemory, live } from './life.js';
import { sample, setSamples, type SampleFile } from './samples.js';
import { createHash, seedRandom } from './shims/crypto.js';
import type { FastifyInstance } from './shims/fastify.js';
import { beside, mkdirSync, writeFileSync } from './shims/files.js';

export interface Pack {
  snapshot: Snapshot;
  samples: Record<string, SampleFile>;
  placed: [path: string, name: string][];
  /** The panel's stylesheets and scripts and what each of them is, for the version in its address. */
  assets: Record<string, string>;
  finisher: Finisher;
}
export interface Parts { wasm: WebAssembly.Module; initdb: WebAssembly.Module; data: Uint8Array; vector: Uint8Array }

export interface Asked {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  /** Which change of this tab it is. The same number finds the same dice again after a reload. */
  turn?: number;
}

export interface Engine {
  answer(q: Asked): Promise<Finished>;
  /** The address a page really has, and the page: redirects are followed here. */
  page(url: string): Promise<Finished & { url: string }>;
  app: FastifyInstance;
  db: typeof db;
  unknown: string[];
}

export async function createEngine(pack: Pack, parts: Parts, o: { zone: string; seed: number; live: boolean; blob: ((bytes: Uint8Array, mime: string) => string) | null }): Promise<Engine> {
  setLogLevel('error');
  seedRandom(o.seed);
  ownFile('/vector', parts.vector);
  await open({ pgliteWasmModule: parts.wasm, initdbWasmModule: parts.initdb, fsBundle: new Blob([parts.data as BlobPart]) }, pack.snapshot, Date.now());

  setSamples(pack.samples);
  for (const d of ['media', 'music', 'assets', 'bridge', 'quarantine', 'files', 'state']) mkdirSync(`${ROOT}/${d}`);
  for (const [path, name] of pack.placed) beside(path, name, sample(name)?.size ?? 0);
  // Only its digest counts, so the digest is what lies there.
  for (const [name, digest] of Object.entries(pack.assets)) writeFileSync(`/srv/app/public/assets/${name}`, digest);

  const adminCfg: AdminConfig = {
    adminPort: 8787, adminUsername: 'operator', adminPasswordHash: '$argon2id$sample', sessionSecret: 'sample-session-secret-sample-session-secret',
    publicOrigin: ORIGIN, rpId: new URL(ORIGIN).hostname, webauthnOrigin: ORIGIN, rpName: 'Admin Panel',
  };
  const cfg: Config = {
    botDisplayName: 'CIND3R3LLA', simplexDbPrefix: `${ROOT}/state/simplex/core`, simplexSendVia: 'unknown', simplexFilesFolder: `${ROOT}/files`, groupName: '',
    mediaRoot: `${ROOT}/media`, musicRoot: `${ROOT}/music`, assetRoot: `${ROOT}/assets`, bridgeMediaRoot: `${ROOT}/bridge`, quarantineRoot: `${ROOT}/quarantine`,
    backupStatusPath: `${ROOT}/state/backup-status.json`, backupRequestPath: `${ROOT}/state/backup-request`, backupProgressPath: `${ROOT}/state/backup-progress.json`,
    avatarPath: `${ROOT}/assets/${(await db.query<{ a: string | null }>('SELECT avatar_path AS a FROM cinderella_bot_profiles ORDER BY id LIMIT 1')).rows[0]?.a ?? ''}`, databaseUrl: 'postgres://sample:sample@127.0.0.1:5432/sample', logLevel: 'info',
  };
  const settings = await SettingsService.load(db, 'info');
  setLogLevel('error');
  const security = await SecurityService.load(db);
  const archive = await ArchiveService.load(db);
  const interaction = await InteractionService.load(db);
  const plugins = await PluginService.load(db);
  const claude = await ClaudeThinker.load(db, { secure: false });
  setClaude(claude);
  const ai = await AiRuntimeService.load(db, { enabled: true, baseUrl: 'http://127.0.0.1:11434', model: 'qwen3:14b', timeoutMs: 20_000 }, { claude });
  setBotPersonalityService(await BotPersonalityService.load(db));
  setPromptRuleService(await PromptRuleService.load(db));
  setModerationService(await ModerationService.load(db));
  const embedder = new Embedder({ config: { baseUrl: 'http://127.0.0.1:11434', timeoutMs: 20_000 } });
  setKnowledgeService(new KnowledgeService({ db, embedder, settings: () => plugins.getKnowledge(), transaction: withTransaction }));
  setWebSearchService(new WebSearchService({ settings: () => plugins.getWebSearch(), embed: embedder }));
  const { rows } = await db.query<{ id: string }>('SELECT id FROM cinderella_bot_profiles ORDER BY id LIMIT 2');
  const [first, second] = rows.map((r) => Number(r.id)) as [number, number];
  await Promise.all([first, second].flatMap((id) => [interaction.refreshFor(id), plugins.refreshFor(id)]));
  giveJobsTheirNeeds(interaction, plugins);
  await playCore(db, plugins, { first, second });
  await fillMemory(cfg, ai, first, second);

  const app = buildServer({ db, adminCfg, cfg, settings, security, archive, interaction, plugins, mediaRoot: cfg.mediaRoot, transaction: withTransaction, registerViews: registerAdminViews } as never) as unknown as FastifyInstance;

  const jar = new Map<string, string>([['panel_zone', o.zone]]);
  const session = await new SessionStore(db, () => ({ idleMs: 1e10, absoluteMs: 1e10 })).create('operator', 'passkey');
  jar.set(SESSION_COOKIE, `${session.id}.demo`);
  if (o.live) {
    await startQueue({ db });
    live(cfg, first);
  }
  seedRandom(null);

  const lastPasskey = async (): Promise<string> => (await db.query<{ id: string }>('SELECT credential_id AS id FROM webauthn_credentials WHERE NOT locked ORDER BY id LIMIT 1')).rows[0]?.id ?? '';

  async function ask(q: Asked): Promise<Awaited<ReturnType<FastifyInstance['inject']>>> {
    let payload = q.body;
    const path = q.url.split('?')[0];
    // Whoever signs in gets in: there is nothing behind this door but the sample again.
    if (q.method === 'POST' && path === '/login') {
      const p = new URLSearchParams(payload);
      p.set('username', 'operator');
      if (!/^\d{6}$/.test(p.get('totp') ?? '')) p.set('totp', '000000');
      payload = p.toString();
    }
    if (q.method === 'POST' && /^\/webauthn\/(?:login|stepup)\/verify$/.test(path ?? '')) payload = JSON.stringify({ id: await lastPasskey(), rawId: '', response: {}, type: 'public-key', clientExtensionResults: {} });
    const r = await app.inject({
      method: q.method, url: q.url, headers: { accept: 'text/html', ...q.headers, cookie: [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ') },
      ...(payload === undefined ? {} : { payload }),
    });
    const set = r.headers['set-cookie'];
    for (const line of Array.isArray(set) ? set : []) {
      const [pair = ''] = line.split(';');
      const at = pair.indexOf('=');
      if (/Max-Age=0\b/.test(line)) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), decodeURIComponent(pair.slice(at + 1)));
    }
    return r;
  }
  const done = (r: Awaited<ReturnType<typeof ask>>): Promise<Finished> => finish(r, pack.finisher, (url) => ask({ method: 'GET', url }), o.blob);

  /** One change after the other. Reading goes on beside a change that takes its time. */
  let line: Promise<unknown> = Promise.resolve();
  const answer = (q: Asked): Promise<Finished> => {
    if (q.method === 'GET') return ask(q).then(done);
    const mine = line.then(async () => {
      seedRandom(createHash('sha256').update(`${String(o.seed)}:${String(q.turn ?? 0)}`).digest().readInt32BE(0));
      try {
        return await done(await ask(q));
      } finally {
        seedRandom(null);
      }
    });
    line = mine.catch(() => undefined);
    return mine;
  };
  return {
    app,
    db,
    unknown,
    answer,
    async page(url) {
      let at = url;
      for (let i = 0; i < 6; i++) {
        const r = await ask({ method: 'GET', url: at.split('#')[0] as string });
        const to = r.headers['location'];
        if (r.statusCode < 300 || r.statusCode > 399 || typeof to !== 'string') return { ...(await done(r)), url: at };
        const next = new URL(to, new URL(at, ORIGIN));
        at = next.pathname + next.search + (next.hash || (/#.*/.exec(at)?.[0] ?? ''));
      }
      throw new Error(`The address ${url} leads in a circle.`);
    },
  };
}
