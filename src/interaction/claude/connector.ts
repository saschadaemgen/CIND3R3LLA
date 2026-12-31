/**
 * The way to Anthropic: the Messages API, plain `fetch` (CCB-S6-066, D-334).
 *
 * THE ADDRESS STANDS HERE AND NOWHERE ELSE, and no setting changes it. No redirect is followed, the
 * whole call has one deadline, and an answer longer than a megabyte is no answer. What is sent was made
 * by `outgoing.ts`; the key is read at the moment of sending and appears in no error.
 *
 * Nothing but the text of a finished answer comes out. Thinking is billed and never read. A refusal, an
 * answer cut at the limit and an empty one are failures.
 *
 * Read on 2026-12-31: platform.claude.com, "Claude API errors", "Refusals and fallback", "Structured
 * outputs", "Prompt caching", and the migration to version 2026-10-21.
 */

import { askModel, ModelSilentError, type ModelFailure, type ModelHealth } from '../model-health.js';
import type { ClaudeModel, Used } from './catalog.js';
import type { Outgoing } from './outgoing.js';

const ENDPOINT = 'https://api.anthropic.com/v1/messages';
const VERSION = '2026-10-21';
const MAX_ANSWER_BYTES = 1_000_000;
const AGAIN_AFTER_MS = 800;

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** Claude was there and gave nothing that can be used. */
export class NoUsableAnswerError extends Error {
  constructor(
    readonly why: 'refused' | 'cut' | 'empty' | 'other',
    readonly used: Used,
  ) {
    super(
      why === 'refused' ? 'Claude declined to answer.' : why === 'cut' ? 'The answer of Claude was cut at the limit.' : why === 'empty' ? 'Claude returned an empty answer.' : 'Claude stopped without a finished answer.',
    );
    this.name = 'NoUsableAnswerError';
  }
}

/** The request never got an answer. `mayCost`: it was cut off on our side, and could be on the bill. */
export class NotAnsweredError extends ModelSilentError {
  constructor(from: ModelSilentError, readonly mayCost: boolean) {
    super(from.message, from.reason, from.status, from.said);
    this.name = 'NotAnsweredError';
  }
}

export interface Answered {
  text: string;
  used: Used;
}

async function limited(response: Response): Promise<string> {
  const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new ModelSilentError('Claude: the answer was larger than a megabyte.', 'other', response.status);
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}

interface Said {
  type: string;
  code: string;
  message: string;
}
function errorIn(body: string): Said {
  try {
    const e = (JSON.parse(body) as { error?: { type?: unknown; message?: unknown; details?: { error_code?: unknown } | null } }).error;
    const text = (v: unknown): string => (typeof v === 'string' ? v : '');
    return { type: text(e?.type), code: text(e?.details?.error_code), message: text(e?.message) };
  } catch {
    return { type: '', code: '', message: '' };
  }
}

/** One of the few kinds an operator can act on. The words of the error are read here and kept nowhere. */
export function failureOf(status: number, said: Said): ModelFailure {
  if (status === 401 || status === 403) return 'key';
  if (status === 402 || said.type === 'billing_error' || said.code === 'enforced_spend_limit_reached') return 'credit';
  if (status === 400 && /credit balance is too low|usage limits?|spend(?:ing)? limit/i.test(said.message)) return 'credit';
  if (status === 429 || status === 529) return 'busy';
  if (status === 404) return 'not-installed';
  if (status === 502 || status === 503) return 'unreachable';
  if (status === 504 || said.type === 'timeout_error') return 'timeout';
  return status >= 500 ? 'cannot-start' : 'other';
}

/** `fetch` with what belongs to every request, and with the errors in our words. */
function toAnthropic(key: string, fetchImpl: FetchLike): FetchLike {
  return async (input, init) => {
    const response = await fetchImpl(input, {
      ...init,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': VERSION },
      redirect: 'error',
    });
    const body = await limited(response);
    if (!response.ok) {
      const reason = failureOf(response.status, errorIn(body));
      throw new ModelSilentError(`Claude: HTTP ${String(response.status)} (${reason}).`, reason, response.status);
    }
    return new Response(body, { status: response.status, headers: { 'content-type': 'application/json' } });
  };
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.ceil(value) : 0);

function usedIn(answer: Record<string, unknown>): Used {
  const u = (answer['usage'] ?? {}) as Record<string, unknown>;
  return {
    input: count(u['input_tokens']),
    written: count(u['cache_creation_input_tokens']),
    read: count(u['cache_read_input_tokens']),
    output: count(u['output_tokens']),
  };
}

export async function askClaude(o: {
  key: string;
  outgoing: Outgoing;
  timeoutMs: number;
  fetchImpl: FetchLike;
  /** `own`: a question of the program's. `asked`: the operator pressed a button. Otherwise for a member. */
  how?: 'own' | 'asked';
  health?: ModelHealth;
  wait?: (ms: number) => Promise<void>;
}): Promise<Answered> {
  const model: ClaudeModel = o.outgoing.model;
  const until = Date.now() + o.timeoutMs;
  const wait = o.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const once = (timeoutMs: number): Promise<unknown> =>
    askModel({
      part: model,
      name: 'Claude',
      fetchImpl: toAnthropic(o.key, o.fetchImpl),
      endpoint: new URL(ENDPOINT),
      body: o.outgoing.body,
      timeoutMs,
      ...(o.how === 'own' ? { own: true } : o.how === 'asked' ? { asked: true } : {}),
      ...(o.health ? { health: o.health } : {}),
    });

  let answer: Record<string, unknown>;
  try {
    try {
      answer = (await once(o.timeoutMs)) as Record<string, unknown>;
    } catch (error) {
      // An overload or a fault of theirs is often over in a second. A wrong key is not.
      const passing = error instanceof ModelSilentError && error.status !== null && error.status >= 500 && error.reason !== 'timeout';
      const left = until - Date.now() - AGAIN_AFTER_MS;
      if (!passing || o.how === 'own' || left < 2000) throw error;
      await wait(AGAIN_AFTER_MS);
      answer = (await once(left)) as Record<string, unknown>;
    }
  } catch (error) {
    if (error instanceof ModelSilentError) throw new NotAnsweredError(error, error.reason === 'timeout' || error.status === 200);
    throw error;
  }

  const used = usedIn(answer);
  const stop = answer['stop_reason'];
  if (stop === 'refusal') throw new NoUsableAnswerError('refused', used);
  if (stop === 'max_tokens' || stop === 'model_context_window_exceeded') throw new NoUsableAnswerError('cut', used);
  if (stop !== 'end_turn') throw new NoUsableAnswerError('other', used);
  const blocks = Array.isArray(answer['content']) ? (answer['content'] as { type?: unknown; text?: unknown }[]) : [];
  const text = blocks.map((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('').trim();
  if (text === '') throw new NoUsableAnswerError('empty', used);
  return { text, used };
}
