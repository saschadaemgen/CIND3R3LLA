/**
 * Runtime control, role routing, model discovery, and content-free operations telemetry for private Ollama.
 *
 * Environment configuration decides whether local AI is available at all. Persisted settings decide
 * whether this process uses local AI and which installed model serves each supported role. Enabling
 * and routing changes are fail-closed because the selected models are verified before the active
 * resolver is changed.
 */

import type { LocalAiConfig } from '../config.js';
import { writeAudit } from '../db/audit.js';
import type { Queryable } from '../db/pool.js';
import { getSetting, setSetting } from '../db/settings.js';
import { log } from '../log.js';
import type { Intent } from './intent.js';
import {
  createOllamaIntentResolver,
  type FetchLike,
  type OllamaResolveFailure,
  type OllamaResolveSuccess,
  type OllamaResolverObserver,
} from './ollama-resolver.js';
import { createModelResolver } from './ollama-resolver.js';
import { generateOllamaReply, generateReply, type AiReplyRequest } from './ollama-reply.js';
import { askForOneWord, ModelSilentError, type ChosenModels, type ModelFailure } from './model-health.js';
import { claudeName } from './claude/catalog.js';
import { NotAskedError, type ClaudeSnapshot, type ClaudeThinker } from './claude/service.js';
import { activeResolverName, resetIntentResolver, setIntentResolver } from './resolver.js';

const RUNTIME_KEY = 'local-ai-runtime';
const ROUTING_KEY = 'local-ai-model-routing';
const ACTIVITY_CAPACITY = 50;

interface StoredRuntimeSettings {
  enabled: boolean;
}

interface StoredRoutingSettings {
  intentModel: string;
  replyModel: string;
}

export interface AiRuntimeMetrics {
  requests: number;
  successes: number;
  failures: number;
  fallbacks: number;
  guardOverrides: number;
  averageLatencyMs: number | null;
  lastLatencyMs: number | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastModelIntent: Intent | null;
  lastFinalIntent: Intent | null;
  lastError: string | null;
}

export interface AiReplyMetrics {
  requests: number;
  successes: number;
  failures: number;
  fallbacks: number;
  averageLatencyMs: number | null;
  lastLatencyMs: number | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastReplyKind: string | null;
  lastReplyMode: AiReplyRequest['mode'] | null;
  lastErrorCategory: string | null;
}

export type AiActivityRole = 'intent' | 'reply' | 'runtime' | 'routing' | 'catalog' | 'probe';
export type AiActivityOutcome = 'success' | 'failure' | 'fallback' | 'change';

export interface AiActivityEvent {
  id: number;
  at: string;
  role: AiActivityRole;
  outcome: AiActivityOutcome;
  model: string | null;
  operation: string;
  latencyMs: number | null;
  detail: string;
}

export interface AiOperationsSummary {
  totalRequests: number;
  successes: number;
  failures: number;
  fallbacks: number;
  successRate: number | null;
  fallbackRate: number | null;
  lastActivityAt: string | null;
  activityCapacity: number;
  contentStored: false;
  metricsPersistence: 'memory';
}

export interface AiOperationsTelemetry {
  summary: AiOperationsSummary;
  intent: AiRuntimeMetrics & { model: string };
  reply: AiReplyMetrics & { model: string };
  recent: AiActivityEvent[];
}

/** What one of the chosen models said to the check of the operator's. */
export interface AiModelAnswer {
  model: string;
  /** What it is chosen for. */
  roles: ('intent' | 'reply')[];
  ok: boolean;
  latencyMs: number;
  /** Why there was no answer. */
  reason: ModelFailure | null;
}

export interface AiProbeSnapshot {
  /** Each chosen model, asked for one word. Empty when the last check did not get that far or did not ask. */
  answers: AiModelAnswer[];
  at: string | null;
  ok: boolean | null;
  latencyMs: number | null;
  modelPresent: boolean | null;
  error: string | null;
}

export interface AiModelInfo {
  name: string;
  sizeBytes: number | null;
  modifiedAt: string | null;
  family: string | null;
  parameterSize: string | null;
  quantizationLevel: string | null;
}

export interface AiModelCatalogSnapshot {
  at: string | null;
  ok: boolean | null;
  latencyMs: number | null;
  models: AiModelInfo[];
  error: string | null;
}

export interface AiModelRoutingSnapshot {
  defaultModel: string;
  intentModel: string;
  replyModel: string;
}

/** Who thinks for her (CCB-S6-066): her fixed rules, the model of the operator's own, or Claude. */
export type Thinker = 'rules' | 'local' | 'claude';

export interface AiRuntimeSnapshot {
  thinker: Thinker;
  /** The models that are asked right now, whoever runs them. For what watches whether they answer. */
  inUse: ChosenModels;
  /** Null where this process was started without it (the checks of the local model). */
  claude: ClaudeSnapshot | null;
  available: boolean;
  requestedEnabled: boolean;
  enabled: boolean;
  activeResolver: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  routing: AiModelRoutingSnapshot;
  metrics: AiRuntimeMetrics;
  replyMetrics: AiReplyMetrics;
  operations: AiOperationsTelemetry;
  probe: AiProbeSnapshot;
  catalog: AiModelCatalogSnapshot;
}

export interface AiRuntimeDeps {
  fetchImpl?: FetchLike;
  now?: () => Date;
  claude?: ClaudeThinker;
}

interface MutableIntentMetrics {
  requests: number;
  successes: number;
  failures: number;
  fallbacks: number;
  guardOverrides: number;
  totalLatencyMs: number;
  lastLatencyMs: number | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastModelIntent: Intent | null;
  lastFinalIntent: Intent | null;
  lastError: string | null;
}

interface MutableReplyMetrics {
  requests: number;
  successes: number;
  failures: number;
  fallbacks: number;
  totalLatencyMs: number;
  lastLatencyMs: number | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastReplyKind: string | null;
  lastReplyMode: AiReplyRequest['mode'] | null;
  lastErrorCategory: string | null;
}

function emptyIntentMetrics(): MutableIntentMetrics {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    fallbacks: 0,
    guardOverrides: 0,
    totalLatencyMs: 0,
    lastLatencyMs: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastModelIntent: null,
    lastFinalIntent: null,
    lastError: null,
  };
}

function emptyReplyMetrics(): MutableReplyMetrics {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    fallbacks: 0,
    totalLatencyMs: 0,
    lastLatencyMs: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastReplyKind: null,
    lastReplyMode: null,
    lastErrorCategory: null,
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function storedPreference(value: unknown, fallback: boolean): boolean {
  const enabled = record(value)['enabled'];
  return typeof enabled === 'boolean' ? enabled : fallback;
}

function cleanModelName(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

function storedRouting(value: unknown, fallback: string): StoredRoutingSettings {
  const raw = record(value);

  return {
    intentModel: cleanModelName(raw['intentModel'], fallback),
    replyModel: cleanModelName(raw['replyModel'], fallback),
  };
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function modelCatalog(value: unknown): AiModelInfo[] {
  const models = record(value)['models'];
  if (!Array.isArray(models)) throw new Error('Ollama returned an invalid model list.');

  return models
    .map((entry): AiModelInfo | null => {
      const item = record(entry);
      const details = record(item['details']);
      const name = optionalString(item['name'] ?? item['model']);

      if (!name) return null;

      return {
        name,
        sizeBytes: optionalNumber(item['size']),
        modifiedAt: optionalString(item['modified_at']),
        family: optionalString(details['family']),
        parameterSize: optionalString(details['parameter_size']),
        quantizationLevel: optionalString(details['quantization_level']),
      };
    })
    .filter((model): model is AiModelInfo => model !== null)
    .sort((left, right) => left.name.localeCompare(right.name));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const SILENT_CATEGORY: Record<ModelFailure, string> = {
  unreachable: 'unreachable',
  'cannot-start': 'http-error',
  'not-installed': 'unavailable',
  timeout: 'timeout',
  key: 'key-refused',
  credit: 'no-credit',
  busy: 'too-many-requests',
  other: 'http-error',
};

/** How long a model may take for one word when the operator asks: it may have to be loaded first. */
const ONE_WORD_MS = 120_000;

function safeErrorCategory(error: unknown): string {
  if (error instanceof NotAskedError) return error.why === 'day' || error.why === 'month' ? 'budget-used' : error.why === 'hour' ? 'member-limit' : 'not-sent';
  if (error instanceof ModelSilentError) return SILENT_CATEGORY[error.reason];
  const message = errorMessage(error).toLowerCase();

  if (message.includes('timed out') || message.includes('abort')) return 'timeout';
  if (message.includes('http')) return 'http-error';
  if (
    message.includes('malformed') ||
    message.includes('invalid') ||
    message.includes('empty') ||
    message.includes('no completion')
  ) {
    return 'invalid-output';
  }
  if (
    message.includes('required literal') ||
    message.includes('blocked text') ||
    message.includes('unsafe')
  ) {
    return 'guard-rejection';
  }
  if (
    message.includes('not installed') ||
    message.includes('missing') ||
    message.includes('unavailable')
  ) {
    return 'unavailable';
  }

  return 'runtime-error';
}

function uniqueModels(routing: StoredRoutingSettings): string[] {
  return [...new Set([routing.intentModel, routing.replyModel])];
}

function average(total: number, requests: number): number | null {
  return requests > 0 ? Math.round((total / requests) * 10) / 10 : null;
}

function rate(value: number, total: number): number | null {
  return total > 0 ? Math.round((value / total) * 1000) / 10 : null;
}

let activeRuntime: AiRuntimeService | undefined;

export class AiRuntimeService implements OllamaResolverObserver {
  private requestedEnabled: boolean;
  private routingState: StoredRoutingSettings;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => Date;
  private readonly claude: ClaudeThinker | null;
  private intentMetricsState: MutableIntentMetrics = emptyIntentMetrics();
  private replyMetricsState: MutableReplyMetrics = emptyReplyMetrics();
  private activityState: AiActivityEvent[] = [];
  private activitySequence = 0;
  private probeState: AiProbeSnapshot = {
    answers: [],
    at: null,
    ok: null,
    latencyMs: null,
    modelPresent: null,
    error: null,
  };
  private catalogState: AiModelCatalogSnapshot = {
    at: null,
    ok: null,
    latencyMs: null,
    models: [],
    error: null,
  };

  private constructor(
    private readonly db: Queryable,
    private readonly config: LocalAiConfig,
    requestedEnabled: boolean,
    routing: StoredRoutingSettings,
    deps: AiRuntimeDeps,
  ) {
    this.requestedEnabled = requestedEnabled;
    this.routingState = routing;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.now = deps.now ?? (() => new Date());
    this.claude = deps.claude ?? null;
  }

  thinker(): Thinker {
    return this.claude?.active() === true ? 'claude' : this.isEnabled() ? 'local' : 'rules';
  }

  /** The model that writes, by the name its health is kept under. */
  private writes(): string {
    return this.claude?.active() === true ? this.claude.chosen().replyModel : this.routingState.replyModel;
  }
  private sorts(): string {
    return this.claude?.active() === true ? this.claude.chosen().intentModel : this.routingState.intentModel;
  }

  static async load(
    db: Queryable,
    config: LocalAiConfig,
    deps: AiRuntimeDeps = {},
  ): Promise<AiRuntimeService> {
    const runtimeSetting = await getSetting(db, RUNTIME_KEY);
    const routingSetting = await getSetting(db, ROUTING_KEY);
    const service = new AiRuntimeService(
      db,
      config,
      storedPreference(runtimeSetting, config.enabled),
      storedRouting(routingSetting, config.model),
      deps,
    );

    activeRuntime = service;
    service.applyResolver();
    return service;
  }

  success(event: OllamaResolveSuccess): void {
    const metrics = this.intentMetricsState;
    const guarded = event.modelIntent !== event.finalIntent;
    const at = this.now().toISOString();

    metrics.requests++;
    metrics.successes++;
    metrics.totalLatencyMs += event.latencyMs;
    metrics.lastLatencyMs = event.latencyMs;
    metrics.lastSuccessAt = at;
    metrics.lastModelIntent = event.modelIntent;
    metrics.lastFinalIntent = event.finalIntent;
    metrics.lastError = null;

    if (guarded) metrics.guardOverrides++;

    this.pushActivity({
      at,
      role: 'intent',
      outcome: 'success',
      model: this.sorts(),
      operation: 'classify',
      latencyMs: event.latencyMs,
      detail: guarded ? 'deterministic guard override' : 'classification accepted',
    });
  }

  failure(event: OllamaResolveFailure): void {
    const metrics = this.intentMetricsState;
    const at = this.now().toISOString();

    metrics.requests++;
    metrics.failures++;
    metrics.fallbacks++;
    metrics.totalLatencyMs += event.latencyMs;
    metrics.lastLatencyMs = event.latencyMs;
    metrics.lastFailureAt = at;
    metrics.lastError = event.error;

    this.pushActivity({
      at,
      role: 'intent',
      outcome: 'fallback',
      model: this.sorts(),
      operation: 'classify',
      latencyMs: event.latencyMs,
      detail: event.silent ? SILENT_CATEGORY[event.silent] : safeErrorCategory(event.error),
    });
  }

  async personalize(request: AiReplyRequest): Promise<string | null> {
    const by = this.thinker();
    if (by === 'rules') {
      request.onModelOff?.();
      return null;
    }
    // A text the application has written is not reworded outside: it can say what somebody agreed to,
    // and it stands well as it is. Neither is a word paid for that only says "one moment".
    if (by === 'claude' && request.mode !== 'conversation' && request.mode !== 'retort') return null;

    const started = performance.now();
    const metrics = this.replyMetricsState;
    const operation = request.kind.slice(0, 80);
    const model = this.writes();
    metrics.requests++;

    try {
      const reply =
        by === 'claude' && this.claude
          ? await generateReply(await this.claude.writer(request), request)
          : await generateOllamaReply(this.configForModel(model), request, this.fetchImpl);
      const latencyMs = Math.round((performance.now() - started) * 10) / 10;
      const at = this.now().toISOString();

      metrics.successes++;
      metrics.totalLatencyMs += latencyMs;
      metrics.lastLatencyMs = latencyMs;
      metrics.lastSuccessAt = at;
      metrics.lastReplyKind = operation;
      metrics.lastReplyMode = request.mode;
      metrics.lastErrorCategory = null;

      this.pushActivity({
        at,
        role: 'reply',
        outcome: 'success',
        model,
        operation,
        latencyMs,
        detail: request.mode,
      });

      // SUCCESS IS LOGGED, and the reason is a briefing (CCB-S4-026, D-130). Only the
      // FAILURE path used to say anything, so a working model lane was indistinguishable
      // from a lane that was never called: both were silence. An operator grepping the
      // journal while she answered found nothing and reasonably concluded she was never
      // asking the model, when in fact she was asking and succeeding.
      //
      // The member's message, the deterministic draft and the model's output are all
      // deliberately absent: this says THAT the model worded a reply and how long it
      // took, never what anybody said.
      log.info(by === 'claude' ? 'Claude worded a reply' : 'Local AI worded a reply', { kind: operation, mode: request.mode, model, latencyMs });

      return reply;
    } catch (error) {
      const latencyMs = Math.round((performance.now() - started) * 10) / 10;
      const at = this.now().toISOString();
      const category = safeErrorCategory(error);
      if (error instanceof ModelSilentError || (error instanceof NotAskedError && error.later)) request.onModelSilent?.();

      metrics.failures++;
      metrics.fallbacks++;
      metrics.totalLatencyMs += latencyMs;
      metrics.lastLatencyMs = latencyMs;
      metrics.lastFailureAt = at;
      metrics.lastReplyKind = operation;
      metrics.lastReplyMode = request.mode;
      metrics.lastErrorCategory = category;

      this.pushActivity({
        at,
        role: 'reply',
        outcome: 'fallback',
        model,
        operation,
        latencyMs,
        detail: category,
      });

      log.warn(
        `${by === 'claude' ? 'Claude' : 'Local AI'} reply wording failed; using the deterministic fallback (${errorMessage(error)}).`,
      );
      return null;
    }
  }

  snapshot(): AiRuntimeSnapshot {
    const intent = this.intentMetricsSnapshot();
    const reply = this.replyMetricsSnapshot();
    const totalRequests = intent.requests + reply.requests;
    const successes = intent.successes + reply.successes;
    const failures = intent.failures + reply.failures;
    const fallbacks = intent.fallbacks + reply.fallbacks;

    const by = this.thinker();
    return {
      thinker: by,
      inUse: { enabled: by !== 'rules', routing: { intentModel: this.sorts(), replyModel: this.writes() } },
      claude: this.claude?.snapshot() ?? null,
      available: this.config.enabled,
      requestedEnabled: this.requestedEnabled,
      enabled: this.isEnabled(),
      activeResolver: activeResolverName(),
      baseUrl: this.config.baseUrl,
      model: this.config.model,
      timeoutMs: this.config.timeoutMs,
      routing: {
        defaultModel: this.config.model,
        intentModel: this.routingState.intentModel,
        replyModel: this.routingState.replyModel,
      },
      metrics: intent,
      replyMetrics: reply,
      operations: {
        summary: {
          totalRequests,
          successes,
          failures,
          fallbacks,
          successRate: rate(successes, totalRequests),
          fallbackRate: rate(fallbacks, totalRequests),
          lastActivityAt: this.activityState.at(-1)?.at ?? null,
          activityCapacity: ACTIVITY_CAPACITY,
          contentStored: false,
          metricsPersistence: 'memory',
        },
        intent: {
          ...intent,
          model: this.sorts(),
        },
        reply: {
          ...reply,
          model: this.writes(),
        },
        recent: this.activityState.map((event) => ({ ...event })),
      },
      probe: { ...this.probeState },
      catalog: {
        ...this.catalogState,
        models: this.catalogState.models.map((model) => ({ ...model })),
      },
    };
  }

  async refreshModels(): Promise<AiModelCatalogSnapshot> {
    if (!this.config.enabled) {
      throw new Error('Local AI is disabled by LOCAL_AI_ENABLED.');
    }

    const started = performance.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const endpoint = new URL('/api/tags', `${this.config.baseUrl}/`);
      const response = await this.fetchImpl(endpoint, { signal: controller.signal });
      if (!response.ok) throw new Error(`Ollama HTTP ${response.status}.`);

      const models = modelCatalog(await response.json());
      const latencyMs = Math.round((performance.now() - started) * 10) / 10;
      const at = this.now().toISOString();

      this.catalogState = {
        at,
        ok: true,
        latencyMs,
        models,
        error: null,
      };

      this.pushActivity({
        at,
        role: 'catalog',
        outcome: 'success',
        model: null,
        operation: 'refresh',
        latencyMs,
        detail: `${models.length} models discovered`,
      });

      return this.snapshot().catalog;
    } catch (error) {
      const message = controller.signal.aborted
        ? `Ollama model discovery timed out after ${this.config.timeoutMs} ms.`
        : errorMessage(error);
      const latencyMs = Math.round((performance.now() - started) * 10) / 10;
      const at = this.now().toISOString();

      this.catalogState = {
        at,
        ok: false,
        latencyMs,
        models: this.catalogState.models.map((model) => ({ ...model })),
        error: message,
      };

      this.pushActivity({
        at,
        role: 'catalog',
        outcome: 'failure',
        model: null,
        operation: 'refresh',
        latencyMs,
        detail: safeErrorCategory(message),
      });

      log.warn(`AI runtime: the list of models could not be read: ${message}`);
      // The error itself, so that whoever shows it can tell our sentence from a library's.
      throw controller.signal.aborted ? new Error(message) : error;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * What "Check now" does (CCB-S6-057): the list, and then one word from each chosen model. The
   * list alone passed for eight hours while the server could start none of them.
   */
  async testConnection(): Promise<AiProbeSnapshot> {
    await this.checkInstalled();
    const answers: AiModelAnswer[] = [];
    for (const model of uniqueModels(this.routingState)) {
      const began = performance.now();
      let reason: ModelFailure | null = null;
      try {
        await askForOneWord({ baseUrl: this.config.baseUrl, model, timeoutMs: ONE_WORD_MS, fetchImpl: this.fetchImpl, how: 'asked' });
      } catch (error) {
        reason = error instanceof ModelSilentError ? error.reason : 'other';
      }
      const answer: AiModelAnswer = {
        model,
        roles: (['intent', 'reply'] as const).filter((role) => this.routingState[role === 'intent' ? 'intentModel' : 'replyModel'] === model),
        ok: reason === null,
        latencyMs: Math.round((performance.now() - began) * 10) / 10,
        reason,
      };
      answers.push(answer);
      this.pushActivity({
        at: this.now().toISOString(),
        role: 'probe',
        outcome: answer.ok ? 'success' : 'failure',
        model,
        operation: 'one-word',
        latencyMs: answer.latencyMs,
        detail: reason === null ? 'answered' : SILENT_CATEGORY[reason],
      });
    }
    const silent = answers.filter((a) => !a.ok).map((a) => a.model);
    const error = silent.length > 0 ? `No answer from: ${silent.join(', ')}.` : null;
    this.probeState = { ...this.probeState, at: this.now().toISOString(), ok: error === null, error, answers };
    if (error !== null) throw new Error(error);
    return { ...this.probeState };
  }

  /** Whether the server has both chosen models. Asks none of them anything. */
  private async checkInstalled(): Promise<AiProbeSnapshot> {
    const started = performance.now();

    try {
      const catalog = await this.refreshModels();
      const installed = new Set(catalog.models.map((model) => model.name));
      const missing = uniqueModels(this.routingState).filter((model) => !installed.has(model));

      if (missing.length > 0) {
        throw new Error(`Selected role model not installed: ${missing.join(', ')}.`);
      }

      const latencyMs = catalog.latencyMs ?? Math.round((performance.now() - started) * 10) / 10;
      const at = this.now().toISOString();

      this.probeState = {
        answers: [],
        at,
        ok: true,
        latencyMs,
        modelPresent: true,
        error: null,
      };

      this.pushActivity({
        at,
        role: 'probe',
        outcome: 'success',
        model: null,
        operation: 'role-models',
        latencyMs,
        detail: 'all selected models present',
      });

      return { ...this.probeState };
    } catch (error) {
      const message = errorMessage(error);
      const latencyMs = Math.round((performance.now() - started) * 10) / 10;
      const at = this.now().toISOString();

      this.probeState = {
        answers: [],
        at,
        ok: false,
        latencyMs,
        modelPresent: false,
        error: message,
      };

      this.pushActivity({
        at,
        role: 'probe',
        outcome: 'failure',
        model: null,
        operation: 'role-models',
        latencyMs,
        detail: safeErrorCategory(message),
      });

      throw error;
    }
  }

  async setRouting(
    intentModel: string,
    replyModel: string,
    actor: string,
  ): Promise<AiRuntimeSnapshot> {
    const nextRouting: StoredRoutingSettings = {
      intentModel: cleanModelName(intentModel, ''),
      replyModel: cleanModelName(replyModel, ''),
    };

    if (!nextRouting.intentModel || !nextRouting.replyModel) {
      throw new Error('Intent and reply model selections are required.');
    }

    const catalog = await this.refreshModels();
    const installed = new Set(catalog.models.map((model) => model.name));
    const missing = uniqueModels(nextRouting).filter((model) => !installed.has(model));

    if (missing.length > 0) {
      throw new Error(`Cannot route to an uninstalled model: ${missing.join(', ')}.`);
    }

    const previous = { ...this.routingState };

    try {
      await setSetting(this.db, ROUTING_KEY, nextRouting satisfies StoredRoutingSettings);
      await writeAudit(this.db, actor, 'local-ai.routing.update', 'local-ai', {
        intentModel: nextRouting.intentModel,
        replyModel: nextRouting.replyModel,
      });
    } catch (error) {
      await setSetting(this.db, ROUTING_KEY, previous).catch(() => undefined);
      throw error;
    }

    this.routingState = nextRouting;
    this.applyResolver();

    this.pushActivity({
      at: this.now().toISOString(),
      role: 'routing',
      outcome: 'change',
      model: null,
      operation: 'role-assignment',
      latencyMs: null,
      detail: 'local role routing updated',
    });

    return this.snapshot();
  }

  async setEnabled(enabled: boolean, actor: string): Promise<AiRuntimeSnapshot> {
    if (enabled) {
      if (!this.config.enabled) {
        throw new Error('Local AI cannot be enabled because LOCAL_AI_ENABLED is false.');
      }

      await this.checkInstalled();

      try {
        await setSetting(this.db, RUNTIME_KEY, { enabled } satisfies StoredRuntimeSettings);
        await writeAudit(this.db, actor, 'local-ai.toggle', 'local-ai', {
          enabled,
          intentModel: this.routingState.intentModel,
          replyModel: this.routingState.replyModel,
        });
      } catch (error) {
        await setSetting(this.db, RUNTIME_KEY, { enabled: false }).catch(() => undefined);
        throw error;
      }

      this.requestedEnabled = true;
      this.applyResolver();

      this.pushActivity({
        at: this.now().toISOString(),
        role: 'runtime',
        outcome: 'change',
        model: null,
        operation: 'enable',
        latencyMs: null,
        detail: 'local AI enabled',
      });

      return this.snapshot();
    }

    this.requestedEnabled = false;
    this.applyResolver();

    try {
      await setSetting(this.db, RUNTIME_KEY, { enabled } satisfies StoredRuntimeSettings);
      await writeAudit(this.db, actor, 'local-ai.toggle', 'local-ai', {
        enabled,
        intentModel: this.routingState.intentModel,
        replyModel: this.routingState.replyModel,
      });
    } catch (error) {
      throw new Error(
        `Rules are active for this process, but the preference could not be persisted: ${errorMessage(error)}`,
      );
    }

    this.pushActivity({
      at: this.now().toISOString(),
      role: 'runtime',
      outcome: 'change',
      model: null,
      operation: 'disable',
      latencyMs: null,
      detail: 'deterministic rules enabled',
    });

    return this.snapshot();
  }

  /**
   * Somebody else thinks for her from the next message on. The one before keeps on until the new one is
   * ready, so a choice that is refused changes nothing.
   */
  async setThinker(to: Thinker, actor: string, o: { privacyNamed: boolean; hasPrivacyPage: boolean } = { privacyNamed: false, hasPrivacyPage: false }): Promise<AiRuntimeSnapshot> {
    if (to === 'claude') {
      if (!this.claude) throw new Error('Claude is not part of this process.');
      await this.claude.switchOn(o, actor);
    } else {
      // Claude is switched off for the fixed rules: where the local model was not chosen, that is all.
      if (to === 'local' || this.requestedEnabled || this.claude?.active() !== true) await this.setEnabled(to === 'local', actor);
      await this.claude?.switchOff(actor);
    }
    this.applyResolver();
    return this.snapshot();
  }

  /** After the key, the models or the budget were changed. */
  claudeChanged(): void {
    this.applyResolver();
  }

  async resetTelemetry(actor: string): Promise<AiRuntimeSnapshot> {
    await writeAudit(this.db, actor, 'local-ai.telemetry.reset', 'local-ai', {
      previousIntentRequests: this.intentMetricsState.requests,
      previousReplyRequests: this.replyMetricsState.requests,
      previousActivityEvents: this.activityState.length,
    });

    this.intentMetricsState = emptyIntentMetrics();
    this.replyMetricsState = emptyReplyMetrics();
    this.activityState = [];
    this.activitySequence = 0;

    return this.snapshot();
  }

  private intentMetricsSnapshot(): AiRuntimeMetrics {
    const metrics = this.intentMetricsState;

    return {
      requests: metrics.requests,
      successes: metrics.successes,
      failures: metrics.failures,
      fallbacks: metrics.fallbacks,
      guardOverrides: metrics.guardOverrides,
      averageLatencyMs: average(metrics.totalLatencyMs, metrics.requests),
      lastLatencyMs: metrics.lastLatencyMs,
      lastSuccessAt: metrics.lastSuccessAt,
      lastFailureAt: metrics.lastFailureAt,
      lastModelIntent: metrics.lastModelIntent,
      lastFinalIntent: metrics.lastFinalIntent,
      lastError: metrics.lastError,
    };
  }

  private replyMetricsSnapshot(): AiReplyMetrics {
    const metrics = this.replyMetricsState;

    return {
      requests: metrics.requests,
      successes: metrics.successes,
      failures: metrics.failures,
      fallbacks: metrics.fallbacks,
      averageLatencyMs: average(metrics.totalLatencyMs, metrics.requests),
      lastLatencyMs: metrics.lastLatencyMs,
      lastSuccessAt: metrics.lastSuccessAt,
      lastFailureAt: metrics.lastFailureAt,
      lastReplyKind: metrics.lastReplyKind,
      lastReplyMode: metrics.lastReplyMode,
      lastErrorCategory: metrics.lastErrorCategory,
    };
  }

  private pushActivity(event: Omit<AiActivityEvent, 'id'>): void {
    this.activitySequence++;
    this.activityState.push({
      id: this.activitySequence,
      ...event,
    });

    if (this.activityState.length > ACTIVITY_CAPACITY) {
      this.activityState.splice(0, this.activityState.length - ACTIVITY_CAPACITY);
    }
  }

  private configForModel(model: string): LocalAiConfig {
    return {
      ...this.config,
      model,
    };
  }

  private isEnabled(): boolean {
    return this.config.enabled && this.requestedEnabled;
  }

  private applyResolver(): void {
    if (this.claude?.active() === true) {
      setIntentResolver(createModelResolver(this.claude.sorter(), { observer: this }));
      log.info('Claude thinks for her: it is asked where the fixed rules are not sure.');
      return;
    }
    if (this.isEnabled()) {
      setIntentResolver(
        createOllamaIntentResolver(this.configForModel(this.routingState.intentModel), {
          fetchImpl: this.fetchImpl,
          observer: this,
        }),
      );
      log.info(
        `Local AI runtime enabled with intent model "${this.routingState.intentModel}" and reply model "${this.routingState.replyModel}".`,
      );
      return;
    }

    resetIntentResolver();
    log.info('Local AI runtime disabled; deterministic rules are active.');
  }
}

function unavailableSnapshot(): AiRuntimeSnapshot {
  const metrics: AiRuntimeMetrics = {
    requests: 0,
    successes: 0,
    failures: 0,
    fallbacks: 0,
    guardOverrides: 0,
    averageLatencyMs: null,
    lastLatencyMs: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastModelIntent: null,
    lastFinalIntent: null,
    lastError: null,
  };
  const replyMetrics: AiReplyMetrics = {
    requests: 0,
    successes: 0,
    failures: 0,
    fallbacks: 0,
    averageLatencyMs: null,
    lastLatencyMs: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastReplyKind: null,
    lastReplyMode: null,
    lastErrorCategory: null,
  };

  return {
    thinker: 'rules',
    inUse: { enabled: false, routing: { intentModel: '', replyModel: '' } },
    claude: null,
    available: false,
    requestedEnabled: false,
    enabled: false,
    activeResolver: activeResolverName(),
    baseUrl: '',
    model: '',
    timeoutMs: 0,
    routing: {
      defaultModel: '',
      intentModel: '',
      replyModel: '',
    },
    metrics,
    replyMetrics,
    operations: {
      summary: {
        totalRequests: 0,
        successes: 0,
        failures: 0,
        fallbacks: 0,
        successRate: null,
        fallbackRate: null,
        lastActivityAt: null,
        activityCapacity: ACTIVITY_CAPACITY,
        contentStored: false,
        metricsPersistence: 'memory',
      },
      intent: { ...metrics, model: '' },
      reply: { ...replyMetrics, model: '' },
      recent: [],
    },
    probe: {
      answers: [],
      at: null,
      ok: null,
      latencyMs: null,
      modelPresent: null,
      error: null,
    },
    catalog: {
      at: null,
      ok: null,
      latencyMs: null,
      models: [],
      error: null,
    },
  };
}

export function aiRuntimeSnapshot(): AiRuntimeSnapshot {
  return activeRuntime?.snapshot() ?? unavailableSnapshot();
}

export async function refreshAiModelCatalog(): Promise<AiModelCatalogSnapshot> {
  if (!activeRuntime) throw new Error('Local AI runtime is not initialized.');
  return activeRuntime.refreshModels();
}

export async function setAiModelRouting(
  intentModel: string,
  replyModel: string,
  actor: string,
): Promise<AiRuntimeSnapshot> {
  if (!activeRuntime) throw new Error('Local AI runtime is not initialized.');
  return activeRuntime.setRouting(intentModel, replyModel, actor);
}

export async function resetAiOperationsTelemetry(actor: string): Promise<AiRuntimeSnapshot> {
  if (!activeRuntime) throw new Error('Local AI runtime is not initialized.');
  return activeRuntime.resetTelemetry(actor);
}

export async function testAiRuntimeConnection(): Promise<AiProbeSnapshot> {
  if (!activeRuntime) throw new Error('Local AI runtime is not initialized.');
  return activeRuntime.testConnection();
}

export async function setAiRuntimeEnabled(
  enabled: boolean,
  actor: string,
): Promise<AiRuntimeSnapshot> {
  if (!activeRuntime) throw new Error('Local AI runtime is not initialized.');
  return activeRuntime.setEnabled(enabled, actor);
}

/**
 * The model that actually words her replies (CCB-S4-042, D-145).
 *
 * A GIVEN FACT, like the clock (D-140), rather than a line in her history. Asked for her
 * specifications she answered "Qwen3.5, the nine-billion-parameter beast", which was true
 * when the origin text was written and is not true now. A fact that goes stale silently is
 * the failure D-140 already recorded; the fix is the same one, which is to tell her rather
 * than to keep editing prose.
 *
 * Null when no runtime is initialised, and the prompt then says nothing about a model
 * rather than naming one she may not be running.
 */
export function currentReplyModel(): string | null {
  const now = activeRuntime?.snapshot();
  if (!now) return null;
  return now.thinker === 'claude' && now.claude ? `${claudeName(now.claude.writes)}, a model of Anthropic` : now.routing.replyModel;
}

/** Whether her answers are worded by a model somebody else runs (CCB-S6-066). */
export const thinksOutside = (): boolean => activeRuntime?.thinker() === 'claude';

export async function setThinker(to: Thinker, actor: string, o?: { privacyNamed: boolean; hasPrivacyPage: boolean }): Promise<AiRuntimeSnapshot> {
  if (!activeRuntime) throw new Error('The runtime of the models is not initialized.');
  return activeRuntime.setThinker(to, actor, o);
}

export function claudeChanged(): void {
  activeRuntime?.claudeChanged();
}
export async function personalizeAiReply(request: AiReplyRequest): Promise<string | null> {
  if (!activeRuntime) {
    request.onModelOff?.();
    return null;
  }
  return activeRuntime.personalize(request);
}

export function resetAiRuntimeForTests(): void {
  activeRuntime = undefined;
  resetIntentResolver();
}
