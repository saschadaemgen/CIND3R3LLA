/**
 * What the menu says about her right now (CCB-S6-042, D-304): the state under the name and the four
 * lines at its foot. Every value is read, each from the place named beside it, and what cannot be
 * read is left out instead of guessed.
 *
 *   state     `status` (the process), the last call to the model server, `pulse`
 *   SimpleX   the core's own answer to "/version", and its events about servers
 *   model     the runtime's chosen reply model, and how long its last answer took
 *   disk      `statfs` of the folder the media lie in
 *   backup    the record the nightly run leaves
 *
 * It is asked for every few seconds by every open page, so what costs something is kept for a while
 * and nothing here writes.
 */

import { statfs } from 'node:fs/promises';
import { readBackupStatus } from '../../backup/status.js';
import { captureRoomState } from '../../capture/room-service.js';
import { aiRuntimeSnapshot, type AiRuntimeSnapshot } from '../../interaction/ai-runtime.js';
import { modelQueue } from '../../interaction/model-queue.js';
import { pulse } from '../../live/pulse.js';
import { html, type SafeHtml } from '../html.js';
import { status } from '../status.js';
import { backupProblem } from './attention.js';
import { fmtClock } from './clock.js';

export const LIVE_PATH = '/panel/live.json';
/** Long enough for the line in the menu to be full when a page opens. */
const HISTORY_MS = 16_000;

export interface LiveLine {
  id: 'simplex' | 'model' | 'disk' | 'backup';
  href: string;
  name: string;
  value: string;
  trouble: boolean;
  /** 0 to 1, for a bar that shows a share. */
  share?: number;
  /** A bar that moves while something works. */
  busy?: boolean;
}

export interface Live {
  now: number;
  state: { id: 'awake' | 'answering' | 'model' | 'stopped'; word: string; more: string; trouble: boolean };
  beats: { at: number; kind: 'in' | 'out' }[];
  spans: { from: number; to: number | null }[];
  lines: LiveLine[];
}

export interface LiveSources {
  mediaRoot: string;
  backupStatusPath: string;
  /** Injected by the check; the real ones otherwise. */
  now?: () => number;
  ai?: () => AiRuntimeSnapshot;
  fetchImpl?: typeof fetch;
  statfsImpl?: typeof statfs;
}

/* ── kept for a while ──────────────────────────────────────────────────── */

const SLOW_MS = 30_000;
const PROBE_MS = 45_000;
const kept = new Map<string, { at: number; value: Promise<unknown> }>();

function keep<T>(key: string, ms: number, now: number, read: () => Promise<T>): Promise<T> {
  const had = kept.get(key);
  if (had && now - had.at < ms) return had.value as Promise<T>;
  const value = read();
  kept.set(key, { at: now, value });
  return value;
}

/* ── the model server ──────────────────────────────────────────────────── */

/** A failure that says the server was not there, as against one it answered badly. */
const AWAY = new Set(['timeout', 'http-error', 'unavailable', 'runtime-error']);
let awaySince: number | null = null;
let answeredAt = 0;

/** Asks the server for its version: the smallest thing it answers, and no work for the model. */
function probe(s: LiveSources, baseUrl: string, now: number): void {
  void keep('model', PROBE_MS, now, async () => {
    const asked = s.fetchImpl ?? fetch;
    try {
      const res = await asked(new URL('/api/version', `${baseUrl}/`), { signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(String(res.status));
      answeredAt = (s.now ?? Date.now)();
      awaySince = null;
    } catch {
      awaySince ??= (s.now ?? Date.now)();
    }
  });
}

/** Since when the model server has not answered, or null while it does. */
function modelAway(s: LiveSources, ai: AiRuntimeSnapshot, now: number): number | null {
  probe(s, ai.baseUrl, now);
  // What a real answer or a real failure said since the last question counts as well.
  for (const e of [...ai.operations.recent].sort((a, b) => a.id - b.id)) {
    const at = Date.parse(e.at);
    if (at <= answeredAt || (e.role !== 'intent' && e.role !== 'reply')) continue;
    if (e.outcome === 'success') {
      answeredAt = at;
      awaySince = null;
    } else if (e.outcome === 'failure' && AWAY.has(e.detail)) awaySince ??= at;
  }
  return awaySince;
}

/* ── the whole ─────────────────────────────────────────────────────────── */

const seconds = (ms: number): string => (ms < 950 ? `${String(Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);

function gigabytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1000 ? `${(gb / 1024).toFixed(1)} TB` : gb >= 10 ? `${String(Math.round(gb))} GB` : `${gb.toFixed(1)} GB`;
}

export async function readLive(s: LiveSources): Promise<Live> {
  const now = (s.now ?? Date.now)();
  const ai = (s.ai ?? aiRuntimeSnapshot)();
  const { beats, spans } = pulse.since(now - HISTORY_MS);
  const lines: LiveLine[] = [];

  const link = status.simplex;
  if (link.version !== null) {
    const known = link.servers.size > 0;
    const connected = [...link.servers.values()].filter(Boolean).length;
    const down = status.botState !== 'running';
    // Without one word from the core about a server, whether she is connected is not known.
    lines.push({
      id: 'simplex',
      href: '/home#state',
      name: `SimpleX ${link.version}`,
      value: down ? 'not running' : !known ? 'running' : connected > 0 ? 'connected' : 'not connected',
      trouble: down ? status.botState !== 'starting' : known && connected === 0,
    });
  }

  const away = ai.enabled ? modelAway(s, ai, now) : null;
  const last = modelQueue.lastAnswer();
  const working = modelQueue.inFlight() > 0;
  if (ai.enabled) {
    lines.push({
      id: 'model',
      href: '/engine/telemetry',
      name: ai.routing.replyModel,
      value: away !== null ? 'not reachable' : working ? 'working' : last === null ? 'no answer yet' : `last answer ${seconds(last.ms)}`,
      trouble: away !== null,
      ...(working && away === null ? { busy: true } : {}),
    });
  } else lines.push({ id: 'model', href: '/engine/runtime', name: 'Model', value: 'off, fixed rules', trouble: false });

  const disk = await keep('disk', SLOW_MS, now, async () => {
    try {
      const d = await (s.statfsImpl ?? statfs)(s.mediaRoot);
      return d.blocks > 0 ? { free: d.bavail * d.bsize, share: 1 - d.bavail / d.blocks } : null;
    } catch {
      return null; // a folder that is not there says nothing about the disk
    }
  });
  if (disk) {
    const full = disk.share > 0.95 || disk.free < 5 * 1024 ** 3;
    lines.push({ id: 'disk', href: '/publishing/retention', name: 'Disk', value: full ? `almost full, ${gigabytes(disk.free)}` : `${gigabytes(disk.free)} free`, trouble: full, share: disk.share });
  }

  const backup = await keep('backup', SLOW_MS, now, () => readBackupStatus(s.backupStatusPath));
  const problem = backupProblem(backup, now);
  const finished = backup.status ? Date.parse(backup.status.finishedAt) : NaN;
  const when = Number.isFinite(finished) ? fmtClock(new Date(finished), new Date(now)) : '';
  lines.push({
    id: 'backup',
    href: '/system/backups',
    name: 'Backup',
    value:
      problem === null
        ? `${when}, worked`
        : backup.problem === 'never-run' || !backup.status
          ? backup.problem === 'unreadable' || backup.problem === 'malformed'
            ? 'record unreadable'
            : 'never ran'
          : `${when}, ${backup.status.result === 'failed' ? 'it failed' : 'run missing'}`,
    trouble: problem !== null,
  });

  const since = (at: number): string => `since ${fmtClock(new Date(at), new Date(now))}`;
  const atWork = spans.filter((x) => x.to === null).at(-1);
  const state: Live['state'] =
    status.botState === 'failed' || status.botState === 'disabled'
      ? { id: 'stopped', word: 'Not running', more: since(status.botStateAt), trouble: true }
      : status.botState === 'starting'
        ? { id: 'stopped', word: 'Starting', more: since(status.botStateAt), trouble: false }
        : away !== null
          ? { id: 'model', word: 'Model unreachable', more: since(away), trouble: true }
          : atWork
            ? { id: 'answering', word: 'Answering', more: `in ${groupName(atWork.groupId)}`, trouble: false }
            : { id: 'awake', word: 'Awake', more: since(status.botStateAt), trouble: false };

  return {
    now,
    state,
    beats: beats.map(({ at, kind }) => ({ at, kind })),
    spans: spans.map(({ from, to }) => ({ from, to })),
    lines,
  };
}

function groupName(groupId: number): string {
  return captureRoomState().rooms.find((r) => r.records.some((rec) => rec.groupId === groupId))?.displayName ?? 'a group';
}

/** For the checks: forget what was kept and what was known about the model server. */
export function resetLive(): void {
  kept.clear();
  awaySince = null;
  answeredAt = 0;
}

/* ── markup: the first values stand in the page, the script keeps them ─── */

export function liveStateHtml(live: Live): SafeHtml {
  return html`<strong data-live-word>${live.state.word}</strong> <span data-live-more>${live.state.more}</span>`;
}

export function liveLinesHtml(live: Live): SafeHtml {
  return html`${live.lines.map(
    (l) => html`<a class="lv${l.trouble ? ' lv-bad' : ''}" href="${l.href}" data-live-line="${l.id}">
      <span class="lv-n">${l.name}</span><span class="lv-v">${l.value}</span>
      ${l.share !== undefined || l.id === 'model'
        ? html`<svg class="lv-b${l.busy ? ' lv-busy' : ''}" aria-hidden="true"><rect width="${l.share === undefined ? (l.busy ? '30%' : '0%') : `${(l.share * 100).toFixed(1)}%`}" height="2" /></svg>`
        : ''}
    </a>`,
  )}`;
}
