/**
 * Whether her model answers, and since when not (CCB-S6-057, D-324).
 *
 * THE DEFECT. The model server ran, listed its models and answered its version, and could start
 * none of them: every call came back with an error for eight hours. The menu asked for the
 * version and saw a healthy server, a caught failure was called a fallback and not counted, and
 * nobody was told.
 *
 * So there is one place that knows, and it knows from CALLS TO A MODEL and from nothing else. A
 * list of models or a version says that a program runs, not that a model writes.
 *
 *   - Every call to a model goes through `askModel` below, and what came of it is noted here:
 *     an error of the server, a time limit or no connection begins the outage, any answer ends
 *     it, also one that a guard throws away afterwards. The model was there.
 *   - Two parts are kept apart: the models that sort and write, by their name, and the small one
 *     that checks search results.
 *   - The server's own words are kept only from calls that carried nothing a member wrote. An
 *     error can repeat a piece of what it was sent, and no filter can know which piece.
 *
 * In memory, like the other figures of the engine. `model-watch.ts` asks again after a failure.
 */

import { log } from '../log.js';

/** Why there was no answer, in the few kinds an operator can act on. */
export type ModelFailure = 'unreachable' | 'cannot-start' | 'not-installed' | 'timeout' | 'key' | 'credit' | 'busy' | 'other';

/** The same, in words for a page and for a message. */
export const MODEL_FAILURE_WORDS: Record<ModelFailure, string> = {
  unreachable: 'The model server cannot be reached.',
  'cannot-start': 'The model server answers, but it cannot start the model.',
  'not-installed': 'The model is not installed on the model server.',
  timeout: 'The model took too long to answer.',
  key: 'The model server does not accept the key.',
  credit: 'The credit at the provider is used up.',
  busy: 'The provider refuses more requests at the moment.',
  other: 'The model server refused the request.',
};

/** The same for a model run by Anthropic (CCB-S6-066). */
const AT_ANTHROPIC: Record<ModelFailure, string> = {
  unreachable: 'Anthropic cannot be reached.',
  'cannot-start': 'Anthropic answers with an error of its own.',
  'not-installed': 'This model is not open to your account at Anthropic.',
  timeout: 'Claude took too long to answer.',
  key: 'Anthropic does not accept the key. It is wrong, switched off or has run out.',
  credit: 'The credit at Anthropic is used up, or a limit you set there is reached.',
  busy: 'Too many requests: Anthropic takes no more at the moment.',
  other: 'Anthropic refused the request.',
};

/** Why this one gave no answer. `part` is the name of the model. */
export const failureWords = (part: string, reason: ModelFailure): string =>
  (part.startsWith('claude-') ? AT_ANTHROPIC : MODEL_FAILURE_WORDS)[reason];

/** No answer from a model. `message` is for the log and may name an address. */
export class ModelSilentError extends Error {
  constructor(
    message: string,
    readonly reason: ModelFailure,
    /** The number the server answered with, where it answered at all. */
    readonly status: number | null = null,
    /** The server's own words, only for a call without a member's words in it. */
    readonly said: string | null = null,
  ) {
    super(message);
    this.name = 'ModelSilentError';
  }
}

/** Our own question gave way to somebody's message. No answer and no failure. */
export class GaveWayError extends Error {
  constructor() {
    super('gave way to a call for a member');
    this.name = 'GaveWayError';
  }
}

/** The part of the small model. Every other part is the name of a model. */
export const SMALL_MODEL = 'small';

export interface Outage {
  part: string;
  /** The first failure after the last answer. */
  since: number;
  /** The newest failure. */
  at: number;
  reason: ModelFailure;
  status: number | null;
  said: string | null;
  failures: number;
}

interface Known {
  answeredAt: number | null;
  outage: Outage | null;
}

/** What of the runtime decides which model is hers. */
export interface ChosenModels {
  enabled: boolean;
  routing: { intentModel: string; replyModel: string };
}

export class ModelHealth {
  private readonly parts = new Map<string, Known>();
  private running = 0;
  private lastEnded = 0;
  private stopOwn: (() => void) | null = null;

  constructor(public now: () => number = () => Date.now()) {}

  private of(part: string): Known {
    const had = this.parts.get(part);
    if (had) return had;
    const fresh: Known = { answeredAt: null, outage: null };
    this.parts.set(part, fresh);
    return fresh;
  }

  answered(part: string): void {
    const p = this.of(part);
    p.answeredAt = this.now();
    if (p.outage) {
      log.info(`Model: ${part} answers again after ${String(Math.round((this.now() - p.outage.since) / 1000))} s.`);
      p.outage = null;
    }
  }

  failed(part: string, error: ModelSilentError): void {
    const p = this.of(part);
    const now = this.now();
    if (!p.outage) {
      log.warn(`Model: ${part} does not answer (${error.reason}${error.status === null ? '' : `, ${String(error.status)}`}).`);
      p.outage = { part, since: now, at: now, reason: error.reason, status: error.status, said: error.said, failures: 1 };
      return;
    }
    const same = p.outage.reason === error.reason && p.outage.status === error.status;
    p.outage = {
      ...p.outage,
      at: now,
      reason: error.reason,
      status: error.status,
      // A member's call says nothing of the server's words, so what was known about the same fault stays.
      said: error.said ?? (same ? p.outage.said : null),
      failures: p.outage.failures + 1,
    };
  }

  /** What was known before a restart. A call made since then knows better. */
  restore(part: string, since: number, reason: ModelFailure): void {
    const p = this.of(part);
    if (p.answeredAt !== null || p.outage !== null) return;
    p.outage = { part, since, at: this.now(), reason, status: null, said: null, failures: 1 };
  }

  outage(part: string): Outage | null {
    return this.parts.get(part)?.outage ?? null;
  }

  answeredAt(part: string): number | null {
    return this.parts.get(part)?.answeredAt ?? null;
  }

  /** The outage of the models she sorts and writes with, the one that writes first. Null while they answer. */
  away(chosen: ChosenModels): Outage | null {
    if (!chosen.enabled) return null;
    const reply = this.outage(chosen.routing.replyModel);
    const intent = this.outage(chosen.routing.intentModel);
    if (!reply || !intent) return reply ?? intent;
    return { ...reply, since: Math.min(reply.since, intent.since) };
  }

  /* ── Whose turn it is at the server ────────────────────────────────────── */

  /** A call for somebody begins: a question of our own that is running gives way to it. */
  begin(): () => void {
    this.running++;
    this.stopOwn?.();
    let over = false;
    return () => {
      if (over) return;
      over = true;
      this.running--;
      this.lastEnded = this.now();
    };
  }

  /** Our own question, which may be stopped at any moment. */
  beginOwn(stop: () => void): () => void {
    this.stopOwn = stop;
    return () => {
      if (this.stopOwn === stop) this.stopOwn = null;
    };
  }

  /** Nobody's call is running, and none has just ended: between two calls for one message is a gap. */
  quiet(forMs = 3000): boolean {
    return this.running === 0 && this.stopOwn === null && this.now() - this.lastEnded >= forMs;
  }

  /** For the checks. */
  reset(): void {
    this.parts.clear();
    this.running = 0;
    this.lastEnded = 0;
    this.stopOwn = null;
    this.now = () => Date.now();
  }
}

/** The one record, like the meter beside it: what calls a model lies far below what shows it. */
export const modelHealth = new ModelHealth();

/* ── The call ──────────────────────────────────────────────────────────── */

export interface ModelCall {
  /** Whose health this tells: a model's name, or {@link SMALL_MODEL}. */
  part: string;
  /** What the call is called in an error, "Ollama reply". */
  name: string;
  fetchImpl: (input: string | URL, init?: RequestInit) => Promise<Response>;
  endpoint: URL;
  body: unknown;
  timeoutMs: number;
  /**
   * A question of the program's own, with nothing a member wrote in it. Only then are the server's
   * words kept. It gives way to every other call.
   */
  own?: boolean;
  /** Pressed by the operator: no member's words, and it gives way to nobody. */
  asked?: boolean;
  health?: ModelHealth;
}

/** Sends one request to a model and returns the decoded answer. Throws {@link ModelSilentError}. */
export async function askModel(call: ModelCall): Promise<unknown> {
  const health = call.health ?? modelHealth;
  const controller = new AbortController();
  let gaveWay = false;
  const end = call.own
    ? health.beginOwn(() => {
        gaveWay = true;
        controller.abort();
      })
    : health.begin();
  const timer = setTimeout(() => controller.abort(), call.timeoutMs);
  try {
    const payload = await send(call, controller.signal);
    health.answered(call.part);
    return payload;
  } catch (error) {
    if (gaveWay) throw new GaveWayError();
    const silent =
      error instanceof ModelSilentError
        ? error
        : controller.signal.aborted
          ? new ModelSilentError(`${call.name} timed out after ${String(call.timeoutMs)} ms.`, 'timeout')
          : new ModelSilentError(innermost(error), 'unreachable');
    health.failed(call.part, silent);
    throw silent;
  } finally {
    clearTimeout(timer);
    end();
  }
}

async function send(call: ModelCall, signal: AbortSignal): Promise<unknown> {
  const response = await call.fetchImpl(call.endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(call.body),
    signal,
  });
  if (!response.ok) {
    const said = call.own || call.asked ? serverWords(await response.text().catch(() => '')) : null;
    throw new ModelSilentError(`${call.name} HTTP ${String(response.status)}.`, reasonOf(response.status), response.status, said);
  }
  try {
    return await response.json();
  } catch (error) {
    if (signal.aborted || !(error instanceof SyntaxError)) throw error;
    throw new ModelSilentError(`${call.name} returned an unreadable answer.`, 'other', response.status);
  }
}

function reasonOf(status: number): ModelFailure {
  if (status === 404) return 'not-installed';
  // Something in front of the server that did not reach it.
  if (status === 502 || status === 504) return 'unreachable';
  return status === 500 ? 'cannot-start' : 'other';
}

function innermost(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}, ${error.cause.message}` : error.message;
}

const SAID_MAX = 200;

/** What the server said about a failure, without the paths, names and addresses of its machine. */
export function serverWords(body: string): string | null {
  let text = body;
  try {
    const decoded = JSON.parse(body) as { error?: unknown };
    const { error } = decoded;
    text =
      typeof error === 'string'
        ? error
        : typeof (error as { message?: unknown } | undefined)?.message === 'string'
          ? (error as { message: string }).message
          : '';
  } catch {
    // Not JSON: a page of something in between, or plain text.
    if (/<\w/.test(body)) return null;
  }
  const clean = text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi, '(address)')
    // A folder may have a space in it, so a path on Windows ends at a mark that no path holds.
    .replace(/(?:\b[a-z]:[\\/]|\\\\)[^"'`:*?<>|\r\n]*/gi, '(path)')
    .replace(/(?<![\w.)])~?\/[^\s"'`:]+/g, '(path)')
    .replace(/\[[0-9a-f:]*:[0-9a-f:]*\](?::\d+)?/gi, '(address)')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '(address)')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean === '') return null;
  return clean.length <= SAID_MAX ? clean : `${clean.slice(0, SAID_MAX).replace(/\s+\S*$/, '')} ...`;
}

/* ── One word ──────────────────────────────────────────────────────────── */

/**
 * The smallest question a model can be asked. It names no context size, as no call here does: the
 * server decides it for all of them alike, so nothing is loaded anew for this.
 */
export async function askForOneWord(o: {
  baseUrl: string;
  model: string;
  timeoutMs: number;
  fetchImpl: ModelCall['fetchImpl'];
  how: 'own' | 'asked';
  health?: ModelHealth;
}): Promise<void> {
  await askModel({
    part: o.model,
    name: 'Ollama one word',
    fetchImpl: o.fetchImpl,
    endpoint: new URL('/api/chat', `${o.baseUrl}/`),
    body: {
      model: o.model,
      messages: [{ role: 'user', content: 'Say yes.' }],
      stream: false,
      think: false,
      options: { num_predict: 1, temperature: 0 },
    },
    timeoutMs: o.timeoutMs,
    ...(o.how === 'own' ? { own: true } : { asked: true }),
    ...(o.health ? { health: o.health } : {}),
  });
}
