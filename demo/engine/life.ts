/**
 * What the running program would hold in its memory: how the last replies went, what a guard caught,
 * when the last backup ran. And a little life while a visitor looks: now and then a message comes in
 * and she answers it, which the line under her name shows.
 */

import { noteBridgeTick, noteBridgeTickAlive } from '../../src/plugins/channel-bridge/bridge-log.js';
import { noteMusicSend, noteMusicSkip, noteMusicTick } from '../../src/plugins/music/music-log.js';
import { recordFileDelivery, noteFileWatch } from '../../src/bot/file-log.js';
import { recordBlockedName } from '../../src/interaction/blocked-name-log.js';
import { recordConversation } from '../../src/interaction/conversation-log.js';
import { recordForgedLine } from '../../src/interaction/forgery-log.js';
import { recordInventedRefusal } from '../../src/interaction/invented-refusal-log.js';
import { modelQueue } from '../../src/interaction/model-queue.js';
import { recordNearMiss } from '../../src/interaction/near-misses.js';
import { modelHealth, SMALL_MODEL } from '../../src/interaction/model-health.js';
import { refreshAiModelCatalog, testAiRuntimeConnection, type AiRuntimeService } from '../../src/interaction/ai-runtime.js';
import { pulse } from '../../src/live/pulse.js';
import { recordAttempt } from '../../src/plugins/crypto-prices/attempts.js';
import { keepTime } from '../../src/web/panel/timing.js';
import { status } from '../../src/web/status.js';
import type { Config } from '../../src/config.js';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from './shims/files.js';

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const MIN = 60_000;

const ARCHIVES = [
  { kind: 'db', bytes: 48_211_304, generations: 14 },
  { kind: 'media', bytes: 1_904_221_184, generations: 14 },
  { kind: 'quarantine', bytes: 10_240, generations: 14 },
  { kind: 'core', bytes: 92_733_440, generations: 14 },
  { kind: 'env', bytes: 4_096, generations: 14 },
];
const stamp = (t: number): string => new Date(t).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';

function backupRan(cfg: Config, at: number): void {
  const s = stamp(at);
  writeFileSync(cfg.backupStatusPath, JSON.stringify({
    stamp: s, finishedAt: new Date(at).toISOString(), result: 'ok', exitCode: 0, stage: 'done', backupDir: '/var/backups/sample', retain: 14,
    archives: ARCHIVES.map((a) => ({ ...a, newest: `sample-${a.kind}-${s}.tar.gz` })), warnings: [],
  }));
}

/** A backup that was asked for: the same steps and the same record, over in a few seconds. */
async function runBackup(cfg: Config): Promise<void> {
  const stages = ['database', 'media', 'quarantine', 'messaging-core', 'env'];
  const started = new Date().toISOString();
  for (const [i, current] of stages.entries()) {
    const total = ARCHIVES[i]?.bytes ?? 0;
    for (const part of i === 1 ? [0.2, 0.5, 0.8, 1] : [0.6, 1]) {
      writeFileSync(cfg.backupProgressPath, JSON.stringify({
        state: 'running', stamp: stamp(Date.now()), startedAt: started, updatedAt: new Date().toISOString(), stages, done: stages.slice(0, i), current,
        currentFile: `sample-${current}.tar.gz`, currentBytes: Math.round(total * part), currentTotal: current === 'database' ? 0 : total, substate: part === 1 ? 'encrypting' : 'archiving',
      }));
      if (existsSync(cfg.backupRequestPath)) unlinkSync(cfg.backupRequestPath);
      await wait(1100);
    }
  }
  unlinkSync(cfg.backupProgressPath);
  backupRan(cfg, Date.now());
}

export function fillMemory(cfg: Config, ai: AiRuntimeService, bot: number, second: number): Promise<unknown> {
  const now = Date.now();
  status.simplex.version = '7.2.0';
  for (const s of ['smp1.example.org', 'smp2.example.org', 'smp3.example.org']) status.simplex.servers.set(s, true);
  status.botRunning(status.groups);
  status.startedAt = new Date(now - 53 * 60 * MIN).toISOString();
  status.botStateAt = now - 53 * 60 * MIN;
  status.lastCapturedAt = new Date(now - 4 * MIN).toISOString();
  backupRan(cfg, Math.floor(now / 86_400_000) * 86_400_000 + 2.2 * 3_600_000 > now ? now - 9 * 3_600_000 : Math.floor(now / 86_400_000) * 86_400_000 + 2.2 * 3_600_000);

  const base = { botProfileId: bot, botName: 'CIND3R3LLA' };
  for (let i = 0; i < 14; i++) recordConversation({ at: now - (14 - i) * 7 * MIN, ...base, groupId: i % 3 ? 4 : 6, outcome: i === 5 ? 'unavailable' : i === 9 ? 'repeated' : 'spoken', latencyMs: 900 + ((i * 373) % 1900) });
  recordBlockedName({ at: now - 90 * MIN, botProfileId: bot, kind: 'conversation', literal: 'Jonas', cost: 'stripped', text: 'Jonas, the soup is on until two.' });
  recordForgedLine({ at: now - 300 * MIN, botProfileId: bot, kind: 'conversation', where: 'line', text: 'Source: House rules of the Harbour Café' });
  recordInventedRefusal({ at: now - 200 * MIN, botProfileId: bot, kind: 'conversation', ability: 'LOOKUP', cost: 'stripped', text: "I can't look that up for you." });
  for (const [i, excerpt] of ['Cinderella was a good film, the old one.', 'My cat is called Cinderella too.'].entries()) recordNearMiss({ at: now - (40 + i * 55) * MIN, ...base, groupId: 4, who: i ? 'Hugo' : 'Greta', reason: 'weak-signal-unknown', excerpt, intent: 'UNKNOWN', confidence: 0.2 });
  // The turn above that the model did not answer, and the second one who asked meanwhile.
  recordNearMiss({ at: now - 62 * MIN, ...base, groupId: 6, who: 'Mira', reason: 'no-model', excerpt: 'which boat goes to the island on Sunday?', intent: undefined, confidence: undefined });
  modelHealth.answered(ai.snapshot().routing.replyModel);
  modelHealth.answered(ai.snapshot().routing.intentModel);
  modelHealth.answered(SMALL_MODEL);
  for (let i = 0; i < 8; i++) recordAttempt({ at: 0, provider: 'coingecko', op: i % 3 ? 'quote' : 'resolve', symbol: ['HRB', 'LMN', 'TEA'][i % 3] as string, outcome: 'ok', ms: 180 + i * 23, status: 200 });
  for (let i = 0; i < 5; i++) noteBridgeTick({ at: now - (5 - i) * 61 * MIN, mappingId: 1 + (i % 2), due: 'interval', announced: 1, resolved: 0 });
  noteBridgeTickAlive(now - 20_000);
  noteMusicTick(now - 25_000);
  noteMusicSend();
  noteMusicSkip('gap-too-recent');
  noteFileWatch();
  for (let i = 0; i < 4; i++) recordFileDelivery({ botProfileId: bot, groupId: 4, itemId: 7000 + i, label: ['Paper Boats', 'Slow Tram Home', 'Lights on the Pier', 'post-1.jpg'][i] as string, outcome: i === 3 ? 'transferring' : 'complete', detail: '' }, new Date(now - (i + 1) * 95 * MIN));
  // These took their time a while ago: the meter reads the clock, so the clock says so for a moment.
  const clock = Date.now;
  try {
    for (let i = 0; i < 12; i++) {
      const began = now - (13 - i) * MIN;
      Date.now = () => began;
      const call = modelQueue.start(i % 4 === 3 ? second : bot);
      Date.now = () => began + 1100 + ((i * 417) % 1500);
      modelQueue.finish(call, true, 220 + i * 21);
    }
  } finally {
    Date.now = clock;
  }
  for (const [route, ms, questions] of [['GET /embed/:id', 210, 25], ['GET /publishing/streams/:id', 74, 18], ['GET /publishing/archive', 61, 5], ['GET /publishing/consent', 38, 7], ['GET /home', 31, 11], ['POST /embeds/:id', 66, 20], ['GET /abilities/music', 14, 12], ['GET /character/personality', 5, 4]] as const) {
    for (let i = 0; i < 9; i++) keepTime(route, ms * (0.8 + ((i * 7) % 9) / 14), questions, now - (i + 1) * 47 * MIN);
  }
  for (let i = 0; i < 12; i++) ai.success({ latencyMs: 210 + ((i * 97) % 240), modelIntent: i % 5 ? 'UNKNOWN' : 'MUSIC', finalIntent: i % 5 ? 'UNKNOWN' : 'MUSIC', confidence: 0.9 });
  // The counts of the replies are the service's own; they are set to what the meter above was told.
  Object.assign((ai as unknown as { replyMetricsState: object }).replyMetricsState, { requests: 12, successes: 12, totalLatencyMs: 22_400, lastLatencyMs: 1640, lastSuccessAt: new Date(now - 2 * MIN).toISOString(), lastReplyKind: 'conversation', lastReplyMode: 'conversation' });
  return refreshAiModelCatalog().then(() => testAiRuntimeConnection());
}

/** The timers run in the visitor's tab only, and never while the demo is being built. */
export function live(cfg: Config, bot: number): void {
  const answer = async (): Promise<void> => {
    const group = Math.random() < 0.7 ? 4 : 6;
    pulse.arrived(group, null);
    status.captured();
    if (Math.random() < 0.45) return;
    await pulse.handling(group, async () => {
      await wait(500);
      pulse.modelCalled();
      const call = modelQueue.start(bot);
      await wait(1200 + Math.random() * 1400);
      modelQueue.finish(call, true, 180 + Math.round(Math.random() * 200));
    });
    pulse.sent(group);
  };
  const again = (): void => {
    setTimeout(() => void answer().finally(again), 5_000 + Math.random() * 14_000);
  };
  void answer().finally(again);
  let running = false;
  setInterval(() => {
    noteBridgeTickAlive(Date.now());
    if (running || !existsSync(cfg.backupRequestPath)) return;
    running = true;
    void readFileSync(cfg.backupRequestPath);
    void runBackup(cfg).finally(() => { running = false; });
  }, 700);
}
