/**
 * Engine: the language model behind her, one page per address (CCB-S6-035).
 *
 *   /engine/models      what is installed on the model server, and what each is used for
 *   /engine/runtime     language model or fixed rules, the time limit, how much she can read,
 *                       thinking, variation; then what other code offers this page (a slot)
 *   /engine/routing     which model sorts a message and which one writes the reply
 *   /engine/providers   the model server, and that there is no outside provider
 *   /engine/hardware    what the model server reports, and what was measured by hand
 *   /engine/telemetry   why she answers slowly: timing, waiting, failures, per bot
 *   /engine/testing     the check that the chosen models are installed
 *   /engine/privacy     where the model runs and what it can never do
 *   /engine/audit       every change made to the engine from this panel
 *
 * Everything here holds for ALL BOTS: one model server serves every bot, and no bot has a
 * model of its own. The forms post where they always posted (`/ai/...`), with the field
 * names they always had.
 *
 * Read-only pages are sections of rows, fact lists and tables. A number is never coloured;
 * amber appears only where something needs the operator.
 */

import type { FastifyInstance } from 'fastify';
import {
  aiRuntimeSnapshot,
  refreshAiModelCatalog,
  resetAiOperationsTelemetry,
  setAiModelRouting,
  setThinker,
  testAiRuntimeConnection,
  type AiActivityEvent,
  type AiModelInfo,
  type AiModelRoutingSnapshot,
  type AiRuntimeSnapshot,
} from '../../interaction/ai-runtime.js';
import { html, page, type SafeHtml } from '../html.js';
import { fmtTime } from '../panel/clock.js';
import { ALL_PAGES } from '../panel/structure.js';
import { timesOfTheDay } from '../panel/timing.js';
import type { ViewContext } from '../server.js';
import { renderSlots } from '../panel/slots.js';
import {
  actionForm,
  factList,
  field,
  notice,
  pageHead,
  row,
  section,
  table,
  tag,
  textLink,
  type RowOptions,
} from './ui.js';
import { isPrivateAiHost } from '../../config.js';
import { replyTokenCap } from '../../interaction/ollama-reply.js';
import { replyCharBudget } from '../../interaction/personality.js';
import { failureWords, modelHealth, SMALL_MODEL } from '../../interaction/model-health.js';
import { listDocuments } from '../../db/knowledge.js';
import { legalAddress } from '../../interaction/legal-pages.js';
import { theClaude } from '../../interaction/claude/service.js';
import { CLAUDE_DONE, claudeSections, registerClaude } from './claude.js';
import { EMBEDDING_MODEL } from '../../knowledge/embed.js';
import { modelQueue, type BotModelStats, type ModelQueueSnapshot } from '../../interaction/model-queue.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import {
  CONTEXT_MEASUREMENTS,
  REASONING_WIRE_FIELD,
  REASONING_MEASUREMENTS,
  REASONING_SOURCE,
  SERVED_CONTEXT_TOKENS,
} from '../../interaction/reasoning.js';
import { failureText } from '../failure.js';

/**
 * What the two requests carry besides the reasoning field, stated on the Runtime page.
 *
 * Typed here because the transports hold them as literals and export no constant.
 * `verify:reasoning` reads these three lines and holds each against the transport it
 * describes, so the page cannot go on saying a value the code no longer sends.
 */
const REPLY_TEMPERATURE = '0.7';
const SORT_TEMPERATURE = '0';
const SORT_REASONING_FIELD = "reasoning_effort: 'none'";

/**
 * When the first lines of Telemetry say that something is slowing her down.
 *
 * These decide wording only, never behaviour. A reply counts as waiting for others when a
 * quarter of its time was spent waiting, and as close to the limit when it uses four fifths
 * of the time a call is allowed.
 */
const WAITING_SHARE_WORTH_SAYING = 0.25;
const NEAR_LIMIT_SHARE = 0.8;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Why the engine refused, in the words these pages use.
 *
 * The engine service words its refusals in its own vocabulary ("route", "role model",
 * "Local AI"). The ones it is known to give are said plainly here; anything else is shown as
 * it came, because a refusal nobody foresaw must not be replaced by a guess at what it means.
 */
function refusalText(error: unknown): string {
  const message = errorMessage(error);
  const notInstalled = /^Cannot route to an uninstalled model: (.+)\.$/.exec(message);
  if (notInstalled) {
    return `Not saved: ${notInstalled[1] ?? ''} is not installed on the model server. The choice before it stays.`;
  }
  if (message === 'Intent and reply model selections are required.') {
    return 'Not saved: choose a model for both jobs.';
  }
  const chosenMissing = /^Selected role model not installed: (.+)\.$/.exec(message);
  if (chosenMissing) {
    return `The model server answered, but ${chosenMissing[1] ?? ''} is chosen and is not installed on it. Choose an installed model on Routing, or install it on the model server.`;
  }
  const silent = /^No answer from: (.+)\.$/.exec(message);
  if (silent) return `The model server lists its models, but ${silent[1] ?? ''} did not answer.`;
  if (message.includes('LOCAL_AI_ENABLED')) {
    return 'The language model is switched off for this service. Set LOCAL_AI_ENABLED=true in the environment file on the host and restart the service.';
  }
  const timedOut = /timed out after (\d+) ms/.exec(message);
  if (timedOut) {
    return `The model server did not answer within ${took(Number(timedOut[1]))}. Nothing was changed.`;
  }
  const http = /^Ollama HTTP (\d+)\.$/.exec(message);
  if (http) return `The model server answered with an error (HTTP ${http[1] ?? ''}). Nothing was changed.`;
  if (message === 'Ollama returned an invalid model list.') {
    return 'The model server answered with something that is not a list of models. Nothing was changed.';
  }
  if (message === 'Local AI runtime is not initialized.') {
    return 'The engine was not started in this service, so there is nothing to change here.';
  }
  // A stored line is the last try's own error, which the engine has logged.
  if (typeof error === 'string') {
    return 'The model server could not be reached, or its answer could not be read. The reason is in the log of the service.';
  }
  return failureText('asking the model server', error);
}

function displayTime(value: string | null): string {
  if (!value) return 'Not recorded';
  return fmtTime(value, true);
}

/** A length of time in the unit a person reads: milliseconds under a second, else seconds. */
function took(ms: number | null): string {
  if (ms === null) return 'Not recorded';
  if (ms < 1000) return `${String(Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function displayRate(value: number | null): string {
  return value === null ? 'Not recorded' : `${value.toFixed(1)}%`;
}

function displayBytes(value: number | null): string {
  if (value === null) return 'Unknown';
  if (value < 1024) return `${String(value)} B`;

  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let scaled = value;
  let unit = 'B';

  for (const candidate of units) {
    scaled /= 1024;
    unit = candidate;
    if (scaled < 1024) break;
  }

  return `${scaled >= 100 ? scaled.toFixed(0) : scaled.toFixed(1)} ${unit}`;
}

/**
 * Where the model server is, in the start-up check's OWN terms.
 *
 * The check's predicate and not a local copy (CCB-S5-063): a copy was once narrower than the
 * check, so an address the service had accepted wore the wrong words here. A deployment that
 * started can only show the first answer; the second stays for an address that somehow never
 * went through the check.
 */
function serverPlace(baseUrl: string): 'none' | 'private' | 'outside' | 'invalid' {
  if (!baseUrl) return 'none';
  try {
    return isPrivateAiHost(new URL(baseUrl).hostname) ? 'private' : 'outside';
  } catch {
    return 'invalid';
  }
}

function serverPlaceText(baseUrl: string): string {
  switch (serverPlace(baseUrl)) {
    case 'none':
      return 'No address is set';
    case 'private':
      return 'On this machine or a private network';
    case 'outside':
      return 'Outside this machine and its private network';
    default:
      return 'The address cannot be read';
  }
}

/* ── Small parts ───────────────────────────────────────────────────────── */

function mono(text: string): SafeHtml {
  return html`<code>${text}</code>`;
}

/** A read-only value in a row's control column. */
function val(value: string | SafeHtml): SafeHtml {
  return html`<span class="ev">${value}</span>`;
}

/** One fact as a ruled row: its name, one line, its value. Findable like a setting. */
function fact(
  label: string,
  hint: string | SafeHtml,
  value: string | SafeHtml,
  extra: Partial<RowOptions> = {},
): SafeHtml {
  return row({ label, hint, control: val(value), ...extra });
}

/**
 * Why nothing that needs the model server can be used, and what has to be done first.
 * Null when it can.
 */
function serverBlocked(snapshot: AiRuntimeSnapshot, link = true): SafeHtml | null {
  if (snapshot.available) return null;
  return html`Cannot be used: the language model is switched off for this service. Set
    ${mono('LOCAL_AI_ENABLED=true')} in the environment file on the host and restart the service; then this
    works.${link ? html` What the service was started with is on <a href="/engine/providers">Providers</a>.` : ''}`;
}

interface AiPageQuery {
  saved?: string;
  tested?: string;
  refreshed?: string;
  routed?: string;
  reset?: string;
  error?: string;
  /** What was done about Claude, one of {@link CLAUDE_DONE}. */
  claude?: string;
}

/** The line a page shows after one of its forms was posted the plain way. */
function engineFlash(query: AiPageQuery | undefined): SafeHtml {
  if (!query) return html``;
  if (query.error) return notice('warn', 'Not done', query.error);
  const done = query.claude === undefined ? undefined : CLAUDE_DONE[query.claude];
  if (done) return notice('ok', done[0], done[1]);
  if (query.routed) {
    return notice('ok', 'Saved', 'The next message is sorted and answered by the models you chose.');
  }
  if (query.saved) return notice('ok', 'Switched', 'It holds from the next message, without a restart.');
  if (query.tested === 'failed') return notice('warn', 'The check ran and found a fault', 'What it found stands below.');
  if (query.tested) {
    return notice('ok', 'Checked', 'Both chosen models are installed and answered.');
  }
  if (query.refreshed) return notice('ok', 'Read again', 'The list is what the model server reports now.');
  if (query.reset) {
    return notice('ok', 'Cleared', 'The counts since start and the list of last calls start again from zero.');
  }
  return html``;
}

function enginePage(opts: {
  id: string;
  title: string;
  csrf: string;
  query: AiPageQuery | undefined;
  purpose?: string;
  head?: SafeHtml;
  body: (SafeHtml | null | false | '')[];
}): string {
  return page({
    title: opts.title,
    active: opts.id,
    csrfToken: opts.csrf,
    ...(opts.head ? { head: opts.head } : {}),
    body: html`${pageHead(opts.id, opts.purpose ? { purpose: opts.purpose } : {})}${engineFlash(opts.query)}${opts.body.filter(
      (part): part is SafeHtml => typeof part === 'object' && part !== null,
    )}`,
  });
}

/* ── Models: names, uses ───────────────────────────────────────────────── */

function modelNames(models: AiModelInfo[], routing: AiModelRoutingSnapshot): string[] {
  return [
    ...new Set([
      ...models.map((model) => model.name),
      routing.defaultModel,
      routing.intentModel,
      routing.replyModel,
    ]),
  ]
    .filter((name) => name !== '')
    .sort((left, right) => left.localeCompare(right));
}

/** The script's own words for what a model is used for: `intent`, `reply`, `default`. */
function modelRoleNames(model: AiModelInfo, routing: AiModelRoutingSnapshot): string[] {
  const roles: string[] = [];

  if (model.name === routing.intentModel) roles.push('intent');
  if (model.name === routing.replyModel) roles.push('reply');
  if (model.name === routing.defaultModel) roles.push('default');

  return roles;
}

const ROLE_WORDS: Record<string, string> = {
  intent: 'sorts messages',
  reply: 'writes replies',
  default: 'named at start',
};

function modelUseTags(model: AiModelInfo, routing: AiModelRoutingSnapshot): SafeHtml {
  const roles = modelRoleNames(model, routing);
  if (roles.length === 0) return tag('not in use', 'off');
  return html`<span class="en-tags"
    >${roles.map((role) => tag(ROLE_WORDS[role] ?? role, role === 'default' ? 'plain' : 'on'))}</span
  >`;
}

function listState(snapshot: AiRuntimeSnapshot): string {
  if (snapshot.catalog.ok === true) {
    const n = snapshot.catalog.models.length;
    return `Read: ${String(n)} model${n === 1 ? '' : 's'}`;
  }
  if (snapshot.catalog.ok === false) return 'Could not be read';
  return 'Not read yet';
}

/* ── /engine/models ────────────────────────────────────────────────────── */

function modelsSections(snapshot: AiRuntimeSnapshot, csrf: string): SafeHtml[] {
  const models = snapshot.catalog.models;
  const routing = snapshot.routing;
  const blocked = serverBlocked(snapshot);
  const change = textLink('/engine/routing', 'Change on Routing');

  const inUse = section({
    title: 'In use',
    id: 'in-use',
    purpose:
      'Two models work on every message spoken to her: one sorts it, one writes the reply. Both can be the same model.',
    scope: 'all',
    rows: [
      row({
        label: 'Writes her replies',
        hint: 'The model that words every answer she gives.',
        control: html`${val(routing.replyModel || 'None chosen')}${change}`,
        free: true,
      }),
      row({
        label: 'Sorts each message',
        hint: 'The model that decides what a message is before anything is done with it.',
        control: html`${val(routing.intentModel || 'None chosen')}${change}`,
        free: true,
      }),
      fact(
        'Named at start',
        html`The model the service was started with (${mono('LOCAL_AI_MODEL')}). It does both jobs until
          you choose others, and it is the default the Routing page compares against.`,
        routing.defaultModel || 'None',
      ),
    ],
  });

  const tableBody =
    models.length > 0
      ? html`<div class="cb mc-tools">
            <span class="fw"
              ><input
                class="fd"
                type="search"
                placeholder="Find a model by name"
                aria-label="Find a model by name"
                data-model-search
            /></span>
            <span class="fw"
              ><select class="fd" aria-label="Show models by what they are used for" data-model-role-filter>
                <option value="all">All models</option>
                <option value="routed">In use for anything</option>
                <option value="intent">Sorts messages</option>
                <option value="reply">Writes replies</option>
                <option value="default">Named at start</option>
                <option value="unassigned">Not in use</option>
              </select></span
            >
            <span class="mut"><strong data-model-visible-count>${String(models.length)}</strong> shown</span>
          </div>
          ${table(
            ['Model', 'Used for', 'Family', 'Size (parameters)', 'Compression (quantization)', 'File size', 'Last changed'],
            models.map((model) => {
              const roles = modelRoleNames(model, routing);
              return html`<tr
                data-model-item
                data-search-value="${model.name} ${model.family ?? ''} ${model.parameterSize ?? ''} ${model.quantizationLevel ?? ''}"
                data-role-value="${roles.length > 0 ? roles.join(' ') : 'unassigned'}"
              >
                <th scope="row">${model.name}</th>
                <td>${modelUseTags(model, routing)}</td>
                <td>${model.family ?? 'Unknown'}</td>
                <td>${model.parameterSize ?? 'Unknown'}</td>
                <td>${model.quantizationLevel ?? 'Unknown'}</td>
                <td class="nw">${displayBytes(model.sizeBytes)}</td>
                <td class="nw">${displayTime(model.modifiedAt)}</td>
              </tr>`;
            }),
            860,
          )}
          <div class="cb mut" data-model-empty hidden><p>No model fits what you typed and chose.</p></div>`
      : html`<div class="cb mut" data-model-none>
          <p>
            ${snapshot.catalog.ok === false
              ? 'The list could not be read, so no model is shown.'
              : 'The list has not been read since the service started. Read it with the button above.'}
          </p>
        </div>`;

  const installed = section({
    title: 'Installed on the model server',
    id: 'installed',
    purpose:
      'What the model server (Ollama) says it has. The list is read on request and kept in memory until the service restarts. It is read only: models are installed and removed on the model server itself, never from this panel.',
    scope: 'all',
    rows: [
      row({
        label: 'Read the list again',
        hint: html`Asks the model server which models it has (${mono('/api/tags')}). Installs, loads and
          removes nothing.`,
        control: actionForm({
          action: '/ai/models/refresh',
          csrf,
          label: 'Read the list again',
          tone: 'primary',
          disabled: blocked !== null,
        }),
        ...(blocked ? { blocked } : {}),
      }),
      fact(
        'State of the list',
        'Whether the last reading worked, and when it was.',
        html`${listState(snapshot)}${snapshot.catalog.at ? html`<span class="mut">, ${displayTime(snapshot.catalog.at)}</span>` : ''}`,
        snapshot.catalog.ok === false && snapshot.catalog.error
          ? { warn: `The last reading failed. ${refusalText(snapshot.catalog.error)}` }
          : {},
      ),
    ],
    body: tableBody,
  });

  return [inUse, installed];
}

/* ── /engine/runtime ───────────────────────────────────────────────────── */

function modeSection(snapshot: AiRuntimeSnapshot, csrf: string): SafeHtml {
  const blocked = serverBlocked(snapshot);
  const chosen = snapshot.requestedEnabled ? 'Language model' : 'Fixed rules';
  const claude = snapshot.thinker === 'claude';
  const inUse = claude ? 'Claude' : snapshot.enabled ? 'Language model' : 'Fixed rules';
  const differs = !claude && snapshot.requestedEnabled !== snapshot.enabled;

  return section({
    title: 'Language model or fixed rules',
    id: 'mode',
    purpose:
      'What sorts the messages spoken to her and words her replies. The switch holds from the next message, needs no restart, and is recorded with your name.',
    scope: 'all',
    rows: [
      row({
        label: 'In use now',
        id: 'mode-in-use',
        hint: 'What is answering at this moment.',
        control: html`<span data-runtime-effective>${tag(inUse, 'on')}</span>`,
        ...(differs
          ? {
              warn: 'Your choice is the language model, but the fixed rules are answering, because the language model is switched off for this service.',
            }
          : {}),
      }),
      row({
        label: 'Your choice',
        id: 'mode-chosen',
        hint: 'What was last chosen here. It is saved and kept over a restart.',
        control: html`<span data-runtime-stored>${val(chosen)}</span>`,
      }),
      row({
        label: 'Language model',
        id: 'mode-local',
        hint: 'A model on your own server sorts each message and words her replies. Switching it on first checks that the model server answers and that both chosen models are installed. If the check fails, nothing changes and the fixed rules keep answering.',
        control: snapshot.enabled && !claude
          ? html`<span data-mode-current="local">${tag('In use', 'on')}</span>`
          : actionForm({
              action: '/ai/runtime',
              csrf,
              label: 'Switch on',
              fields: { mode: 'local' },
              tone: 'primary',
              disabled: blocked !== null,
            }),
        ...(blocked && !snapshot.enabled ? { blocked } : {}),
      }),
      row({
        label: 'Fixed rules only',
        id: 'mode-rules',
        hint: 'No model is asked. Messages are sorted by fixed rules and she answers with her fixed lines. Always available, and needs no model server.',
        // Three states. The model is in use: this is the switch. The fixed rules answer and are
        // the choice: nothing to switch, so it is a statement. The fixed rules answer although
        // the choice is the model (the service was started without it): pressing this makes
        // the fixed rules the choice, so that a later start with the model does not bring it back.
        control: snapshot.enabled || claude
          ? actionForm({
              action: '/ai/runtime',
              csrf,
              label: 'Switch to fixed rules',
              fields: { mode: 'rules' },
              confirm: {
                ask: 'Switch every bot to fixed rules only? No model is asked until you switch it on again.',
                yes: 'Yes, switch to fixed rules',
                done: 'Switched',
              },
            })
          : snapshot.requestedEnabled
            ? actionForm({
                action: '/ai/runtime',
                csrf,
                label: 'Make fixed rules your choice',
                fields: { mode: 'rules' },
              })
            : html`<span data-mode-current="rules">${tag('In use', 'on')}</span>`,
      }),
    ],
  });
}

function limitsSection(snapshot: AiRuntimeSnapshot): SafeHtml {
  return section({
    title: 'Time limit',
    id: 'time-limit',
    purpose: 'How long one answer from the model may take, and what happens when it takes longer.',
    scope: 'all',
    rows: [
      fact(
        'Longest wait for one answer from the model',
        html`Every call to the model server, for sorting and for writing, is given up after this long. It
          is read once at start from ${mono('LOCAL_AI_TIMEOUT_MS')} (in milliseconds) and cannot be
          changed here: edit the environment file on the host and restart the service.`,
        snapshot.timeoutMs > 0 ? `${String(snapshot.timeoutMs / 1000)} seconds` : 'Not set',
        { id: 'time-limit-value' },
      ),
      row({
        label: 'When the model is too slow or fails',
        id: 'when-slow',
        hint: html`For that one message the fixed rules step in: they sort it, or she sends her fixed line
          for the situation in place of the model's wording. The next message asks the model again. Every
          such case is counted, with its reason, on <a href="/engine/telemetry">Telemetry</a>.`,
        wideText: true,
      }),
    ],
  });
}

function contextSection(): SafeHtml {
  return section({
    title: 'How much she can read at once',
    id: 'context',
    purpose:
      'One request to the model holds her laws, the recent chat, documents and the question. This is the room for all of it.',
    scope: 'all',
    rows: [
      fact(
        'Room in one request',
        html`The context window. It is set on the machine that runs the model server, by
          ${mono('OLLAMA_CONTEXT_LENGTH')}, and not by this panel. The application sends no
          ${mono('num_ctx')} of its own, so this one figure holds for every request. It is the figure
          recorded for this deployment; the panel does not read it from the model server.`,
        `${String(SERVED_CONTEXT_TOKENS)} tokens`,
        { id: 'context-size' },
      ),
      row({
        label: 'What that room costs',
        id: 'context-cost',
        hint: 'A larger window needs more graphics memory, and how much depends on the model. The measured figures, per model, are on Hardware.',
        control: textLink('/engine/hardware#memory', 'Hardware'),
      }),
    ],
  });
}

/**
 * How hard she thinks before she speaks (CCB-S4-052, D-154).
 *
 * SHOWN WHETHER OR NOT THERE IS A CONTROL, which was the operator's point and it stands. The
 * reasoning setting was invisible: nothing said whether she thinks before answering, at what
 * depth, or where the value comes from. That is a hidden state in a product whose whole
 * argument is that hidden states are what you cannot trust.
 *
 * It is knowable precisely because it is not a property of the model: it is a parameter this
 * application sends with every request, from the same machine the panel runs on. The value
 * shown is the transport's own constant, and `verify:reasoning` reads it back out of the
 * transport.
 */
function reasoningSection(): SafeHtml {
  return section({
    title: 'Thinking before she answers',
    id: 'thinking',
    purpose:
      'Some models can think a question through before they write. She runs with that switched off, and this section says why.',
    scope: 'all',
    rows: [
      row({
        label: 'Thinking',
        id: 'thinking-state',
        hint: html`The application sends ${mono(REASONING_WIRE_FIELD)} with every request for a reply, and
          ${mono(SORT_REASONING_FIELD)} with every request that sorts a message. That is a choice made in
          the code and not the model server's default: left alone, the model server lets a model that can
          think do so. It is ${REASONING_SOURCE}, so this page states it for certain.`,
        control: html`<span data-reasoning-state>${tag('Off', 'off')}</span>`,
      }),
      row({
        label: 'Why it cannot be switched on here',
        id: 'thinking-why',
        hint: html`A reply may only be so long: between ${String(replyTokenCap(replyCharBudget(1)))} and
          ${String(replyTokenCap(replyCharBudget(10)))} tokens, depending on how talkative the bot is set
          to be. Thinking spends the same allowance. Measured with real requests, switching it on made
          three replies in five come back empty, and an empty reply is replaced by her fixed line. A
          switch that silently swapped three in five of her answers for a fixed one is not worth having,
          and the answers that did come back were not visibly better.`,
        wideText: true,
      }),
    ],
    body: html`${table(
        ['Thinking set to', 'Time for one reply', 'Thinking text produced', 'Replies that came back unusable'],
        REASONING_MEASUREMENTS.map(
          (m) => html`<tr>
            <th scope="row">${m.label}</th>
            <td class="nw">${(m.latencyMs / 1000).toFixed(1)} s</td>
            <td class="nw">${m.reasoningChars === 0 ? 'none' : `${String(m.reasoningChars)} characters`}</td>
            <td class="nw">${String(m.unusableOfFive)} of 5</td>
          </tr>`,
        ),
        560,
      )}
      <div class="cb mut">
        <p>
          Measured once, with five questions for each setting. A larger allowance would make room for
          thinking; that is a different change with costs of its own that nobody has measured.
        </p>
      </div>`,
  });
}

function variationSection(): SafeHtml {
  return section({
    title: 'Why the same question can get two different answers',
    id: 'variation',
    purpose:
      'The model does not pick the same words every time. How freely it picks is fixed in the code; there is no setting for it.',
    scope: 'all',
    rows: [
      fact(
        'Variation when she writes a reply',
        html`How freely the model picks its words (${mono('temperature')}). At 0 the same question gets the
          same answer every time. At this value she sounds alive and not canned, and the same question can
          be answered differently twice, which shows most with a task such as a spelling check.`,
        REPLY_TEMPERATURE,
        { id: 'variation-reply' },
      ),
      fact(
        'Variation when a message is sorted',
        'None: the same message is sorted the same way every time.',
        SORT_TEMPERATURE,
        { id: 'variation-sort' },
      ),
      row({
        label: 'Why there is no setting',
        id: 'variation-why',
        hint: 'She does not tell a task apart from conversation: a request to check spelling is answered the same way as small talk. A setting here would change her whole voice at once, which nobody wants.',
        wideText: true,
      }),
    ],
  });
}

/* ── /engine/routing ───────────────────────────────────────────────────── */

function routingSections(snapshot: AiRuntimeSnapshot, csrf: string): SafeHtml[] {
  const routing = snapshot.routing;
  const names = modelNames(snapshot.catalog.models, routing);
  const info = (name: string): AiModelInfo | undefined => snapshot.catalog.models.find((model) => model.name === name);
  const options = names.map((name): [string, string] => {
    const size = info(name)?.parameterSize;
    return [name, size ? `${name}, ${size}` : name];
  });
  const blocked = serverBlocked(snapshot);
  const unusable = blocked !== null || names.length === 0;
  const listMissing =
    !unusable && snapshot.catalog.ok !== true
      ? html`The list of installed models has not been read, so only the models already chosen are offered.
          Read it on <a href="/engine/models#installed">Models</a>.`
      : null;
  const def = routing.defaultModel ? { def: routing.defaultModel } : {};

  const choose = section({
    title: 'Which local model does what',
    id: 'which-model',
    purpose:
      'Both choices are saved together and hold from the next message. A model that is not installed on the model server is refused, and the choice before it stays. The change is recorded with your name.',
    scope: 'all',
    form: { action: '/ai/routing', csrf, save: 'Save both' },
    rows: [
      row({
        label: 'Writes her replies',
        hint: html`Words the answer from facts the application has already worked out. It cannot send a
          message, read data or do anything by itself (${mono('replyModel')}).`,
        control: field.select('replyModel', routing.replyModel, options, { ...def, disabled: unusable }),
        ...(blocked ? { blocked } : listMissing ? { warn: listMissing } : {}),
      }),
      row({
        label: 'Sorts each message',
        hint: html`Decides what a message spoken to her is: a command, a question to look up, or
          conversation. It only names the kind; the application decides what happens
          (${mono('intentModel')}).`,
        control: field.select('intentModel', routing.intentModel, options, { ...def, disabled: unusable }),
        ...(blocked ? { blocked } : {}),
      }),
    ],
  });

  const sorter = snapshot.thinker === 'claude' ? 'Fixed rules, and Claude where they are not sure' : snapshot.enabled ? 'The language model' : 'Fixed rules';
  const now = section({
    title: 'In use now',
    id: 'in-use',
    purpose: 'What is sorting messages at this moment.',
    scope: 'all',
    rows: [
      fact(
        'Sorting messages right now',
        html`The fixed rules sort when the language model is not in use. The part of the code doing it
          right now is named ${mono(snapshot.activeResolver)}. Language model or fixed rules is chosen on
          <a href="/engine/runtime#mode">Runtime</a>.`,
        html`<span data-routing-effective>${sorter}</span>`,
        { id: 'sorting-now' },
      ),
      fact(
        'Models chosen',
        !routing.intentModel && !routing.replyModel
          ? 'No model is known to this service.'
          : routing.intentModel === routing.replyModel
            ? 'One model does both jobs.'
            : 'A different model for each job.',
        html`<span data-routing-stored
          >${!routing.intentModel && !routing.replyModel
            ? 'None chosen'
            : `${routing.intentModel || 'none'} sorts, ${routing.replyModel || 'none'} writes`}</span
        >`,
        { id: 'models-chosen' },
      ),
    ],
  });

  const path = section({
    title: 'How a message is sorted',
    id: 'how',
    purpose:
      'The models help the application understand and phrase. They never replace its fixed checks, and neither of them can act.',
    scope: 'all',
    body: html`<div class="cb">
      <ol class="en-steps">
        <li><strong>A message arrives for one bot.</strong> Only what that bot can do is on the list of kinds.
          An ability that is switched off for the bot is not on it.</li>
        <li><strong>The first model names the kind.</strong> A command, a question to look up, conversation,
          and so on. It returns the kind and nothing else.</li>
        <li><strong>The application checks the answer.</strong> A kind that is not on the list counts as not
          understood. A request to publish or to withdraw counts only when the fixed rules read the message
          the same way, so a model's mistake cannot start one.</li>
        <li><strong>The application does the work.</strong> It looks things up, reads the archive, or asks the
          member to confirm. No model takes part in this step.</li>
        <li><strong>The second model words the reply.</strong> It gets the finished facts. What it writes is
          checked before it is sent.</li>
      </ol>
    </div>`,
  });

  return [choose, now, path];
}

/* ── /engine/providers ─────────────────────────────────────────────────── */

function providersSections(snapshot: AiRuntimeSnapshot): SafeHtml[] {
  const place = serverPlace(snapshot.baseUrl);
  const server = section({
    title: 'The model server',
    id: 'model-server',
    purpose:
      'One model server (Ollama) does all the work, for every bot. Everything in this section is read once at start from the environment of the service and cannot be changed in the browser.',
    scope: 'all',
    rows: [
      fact(
        'Allowed at start',
        html`Whether the service was started with the language model allowed (${mono('LOCAL_AI_ENABLED')}).
          When it is not, she can only answer from fixed rules, whatever is chosen on Runtime.`,
        snapshot.available ? tag('Allowed', 'on') : tag('Switched off', 'warn'),
        {
          id: 'allowed',
          ...(snapshot.available
            ? {}
            : {
                warn: html`To use the language model, set ${mono('LOCAL_AI_ENABLED=true')} in the
                  environment file on the host and restart the service.`,
              }),
        },
      ),
      fact(
        'Address',
        html`Where the model server is reached (${mono('LOCAL_AI_BASE_URL')}). To change it, edit the
          environment file on the host and restart.`,
        snapshot.baseUrl ? mono(snapshot.baseUrl) : 'Not set',
        { id: 'address' },
      ),
      fact(
        'Where that is',
        'The service refuses to start with an address that is not on this machine or on a private network.',
        place === 'outside' || place === 'invalid' ? tag(serverPlaceText(snapshot.baseUrl), 'warn') : serverPlaceText(snapshot.baseUrl),
        { id: 'place' },
      ),
      fact(
        'Model named at start',
        html`Does both jobs until others are chosen on <a href="/engine/routing">Routing</a>
          (${mono('LOCAL_AI_MODEL')}).`,
        snapshot.routing.defaultModel || 'None',
        { id: 'named-model' },
      ),
      fact(
        'Needs a key or a password',
        'The model server is reached without one, which is why it has to be on a private address.',
        'No',
        { id: 'key' },
      ),
    ],
  });

  const c = snapshot.claude;
  const outside = section({
    title: 'Outside providers',
    id: 'outside',
    purpose: 'Language models run by somebody else.',
    scope: 'all',
    rows: [
      row({
        label: c === null || c.secure ? 'None, and none can be added' : 'Claude, by Anthropic',
        id: 'no-outside-provider',
        hint:
          c === null || c.secure
            ? 'Secure installation: local model only. It is fixed in the environment of the service (SECURE_INSTALLATION), and nobody can change it here.'
            : `The only one there is, and nothing goes to it unless you enter a key and switch it on. ${
                c.on ? 'It is on: what is said to her goes there without names.' : c.hasKey ? 'A key is stored, and it is off: nothing is sent.' : 'No key is stored, so nothing can be sent.'
              } When the local model fails, the fixed rules answer; it is never passed on to Claude by itself.`,
        ...(c === null || c.secure ? { wideText: true } : { control: textLink('/engine/routing#who-thinks', 'Routing') }),
      }),
    ],
  });

  return [server, outside];
}

/* ── /engine/hardware ──────────────────────────────────────────────────── */

function hardwareSections(snapshot: AiRuntimeSnapshot): SafeHtml[] {
  const routing = snapshot.routing;
  const info = (name: string): AiModelInfo | undefined => snapshot.catalog.models.find((model) => model.name === name);
  const used: [string, string][] = [
    ['Sorts each message', routing.intentModel],
    ['Writes her replies', routing.replyModel],
  ];

  const reports = section({
    title: 'What the model server reports',
    id: 'reports',
    purpose:
      'The model server (Ollama) reports which models it has, and their size. That is all this page can read from it.',
    scope: 'all',
    rows: [
      fact(
        'List of installed models',
        html`Read on request, on <a href="/engine/models#installed">Models</a>, and kept in memory until the
          service restarts.`,
        html`<span data-hardware-list>${listState(snapshot)}</span>`,
        {
          id: 'list-state',
          ...(snapshot.catalog.ok === false && snapshot.catalog.error
            ? { warn: `The last reading failed. ${refusalText(snapshot.catalog.error)}` }
            : {}),
        },
      ),
      fact('Last read', 'When the list was last asked for.', displayTime(snapshot.catalog.at), { id: 'last-read' }),
      fact(
        'The model server took',
        'How long it needed to answer that request. A slow answer here means the server or the way to it is slow, before any model has written a word.',
        took(snapshot.catalog.latencyMs),
        { id: 'list-took' },
      ),
      fact('Where it runs', 'From the address the service was started with.', serverPlaceText(snapshot.baseUrl), {
        id: 'where',
      }),
    ],
  });

  const inUse = section({
    title: 'The models in use',
    id: 'in-use',
    purpose: 'What the model server says about the two models that work on every message.',
    scope: 'all',
    body: table(
      ['Job', 'Model', 'Size (parameters)', 'Compression (quantization)', 'File size'],
      used.map(([job, name]) => {
        const model = info(name);
        return html`<tr data-hardware-job>
          <th scope="row">${job}</th>
          <td>${name || 'None chosen'}</td>
          <td>${model?.parameterSize ?? 'Not read'}</td>
          <td>${model?.quantizationLevel ?? 'Not read'}</td>
          <td class="nw">${model ? displayBytes(model.sizeBytes) : 'Not read'}</td>
        </tr>`;
      }),
      620,
    ),
  });

  const memory = section({
    title: 'Graphics memory by context size',
    id: 'memory',
    purpose: html`Measured by hand on a graphics card with 24 GB, once, and written down. These are not live
      figures. The room in one request is ${String(SERVED_CONTEXT_TOKENS)} tokens, set on the model server's
      machine by ${mono('OLLAMA_CONTEXT_LENGTH')}; see <a href="/engine/runtime#context">Runtime</a>.`,
    scope: 'all',
    body: html`${table(
        ['Model', 'Room in one request', 'Memory needed', 'On the graphics card (VRAM)', 'In main memory, on the processor'],
        CONTEXT_MEASUREMENTS.map(
          (c) => html`<tr>
            <th scope="row">${c.model}</th>
            <td class="nw">
              ${String(c.numCtx)} tokens${c.numCtx === SERVED_CONTEXT_TOKENS && c.model === routing.replyModel
                ? html` ${tag('in use', 'on')}`
                : ''}
            </td>
            <td class="nw">${c.totalGb === null ? 'not measured' : `${c.totalGb.toFixed(2)} GB`}</td>
            <td class="nw">${c.vramGb === null ? '' : `${c.vramGb.toFixed(2)} GB`}</td>
            <td class="nw">${c.cpuGb === null ? '' : `${c.cpuGb.toFixed(2)} GB`}</td>
          </tr>`,
        ),
        720,
      )}
      <div class="cb mut">
        <p>
          A model that does not fit on the graphics card is run partly on the processor, and everything gets
          much slower. That happened with qwen3:32b at 32768 tokens: 6.21 GB did not fit. It is a fact about
          that model, which needs a quarter of a megabyte for every token of room, and not about the size of
          the window: qwen3:14b fits entirely on the card at every size it supports, up to its largest,
          40960.
        </p>
        <p>The row that says "not measured" failed to load twice. It is left as it was recorded and not estimated.</p>
      </div>`,
  });

  const unseen = section({
    title: 'What is not reported',
    id: 'not-reported',
    purpose: 'So that an empty space on this page is not read as "all is well".',
    scope: 'all',
    rows: [
      row({
        label: 'Load, temperature and graphics memory in use',
        id: 'not-reported-live',
        hint: html`The panel reads none of them, so it shows none. To see them, look on the machine that runs
          the model server. Whether replies are slow shows on <a href="/engine/telemetry">Telemetry</a>, which
          measures the replies themselves.`,
        wideText: true,
      }),
    ],
  });

  return [reports, inUse, memory, unseen];
}

/* ── /engine/telemetry ─────────────────────────────────────────────────── */

const FAILURE_REASONS: Record<string, string> = {
  timeout: 'the model took longer than the time limit',
  'http-error': 'the model server answered with an error',
  'invalid-output': "the model's answer was empty or not in the agreed form",
  'guard-rejection': 'a check refused what the model wrote',
  unavailable: 'the model is not installed or could not be reached',
  unreachable: 'the model server could not be reached',
  'runtime-error': 'another error',
  'key-refused': 'the key was not accepted',
  'no-credit': 'the credit at the provider is used up',
  'too-many-requests': 'the provider took no more requests',
  'budget-used': 'your own budget is used up',
  'member-limit': 'this member had the most answers for one hour',
  'not-sent': 'it was not a message that may be sent',
};

function reasonText(category: string | null): SafeHtml | string {
  if (!category) return 'None';
  const plain = FAILURE_REASONS[category];
  return plain ? html`${plain} ${mono(category)}` : mono(category);
}

const PART_WORDS: Record<AiActivityEvent['role'], string> = {
  intent: 'Sorting',
  reply: 'Writing',
  runtime: 'Model or rules',
  routing: 'Choice of models',
  catalog: 'List of models',
  probe: 'Check of the models',
};

const OUTCOME_WORDS: Record<AiActivityEvent['outcome'], string> = {
  success: 'worked',
  failure: 'failed',
  fallback: 'fixed rules answered',
  change: 'changed',
};

const OPERATION_WORDS: Record<string, string> = {
  classify: 'sort a message',
  refresh: 'read the list',
  'role-models': 'check the chosen models',
  'one-word': 'ask for one word',
  'role-assignment': 'choose the models',
  enable: 'switch the language model on',
  disable: 'switch to fixed rules',
};

const DETAIL_WORDS: Record<string, string> = {
  'classification accepted': 'accepted as sorted',
  'deterministic guard override': 'set aside by a fixed check',
  'all selected models present': 'both chosen models are installed',
  answered: 'answered',
  'local role routing updated': 'saved',
  'local AI enabled': 'language model in use',
  'deterministic rules enabled': 'fixed rules in use',
};

function operationText(event: AiActivityEvent): SafeHtml | string {
  const known = OPERATION_WORDS[event.operation];
  if (known) return known;
  // A reply's operation is the kind of reply the application asked for, in the code's word.
  return event.role === 'reply' ? html`write a reply ${mono(event.operation)}` : mono(event.operation);
}

function detailText(event: AiActivityEvent): SafeHtml | string {
  const known = DETAIL_WORDS[event.detail];
  if (known) return known;
  const found = /^(\d+) models discovered$/.exec(event.detail);
  if (found) return `${found[1] ?? '0'} models found`;
  if (FAILURE_REASONS[event.detail]) return reasonText(event.detail);
  return mono(event.detail);
}

function mean(total: number, calls: number): number {
  return calls === 0 ? 0 : total / calls;
}

function share(part: number, whole: number): string {
  return whole === 0 ? '0%' : `${String(Math.round((part / whole) * 100))}%`;
}

/**
 * The first lines of the page: what is slowing her down right now, if the figures show it.
 *
 * Read from what is measured, in this order: the model is not in use at all; nothing was
 * written lately; replies failed; replies run into the time limit; replies wait for each
 * other. When none of those holds, the time is the model writing, and the line says so
 * rather than calling it fast or slow, which no threshold here could decide for a group.
 */
/** What a model's state is, and what is known about a failure (CCB-S6-057). */
function answeringRow(label: string, id: string, hint: string, part: string): SafeHtml {
  const outage = modelHealth.outage(part);
  const at = modelHealth.answeredAt(part);
  const when = (ms: number): string => displayTime(new Date(ms).toISOString());
  if (outage === null) {
    return fact(label, hint, at === null ? 'Not asked since the service started' : html`${tag('Answers', 'on')} <span class="mut">last ${when(at)}</span>`, { id });
  }
  return fact(label, hint, html`${tag('Does not answer', 'warn')} <span class="mut">since ${when(outage.since)}</span>`, {
    id,
    warn: html`${failureWords(part, outage.reason)} ${String(outage.failures)}
      ${outage.failures === 1 ? 'call' : 'calls'} came to nothing, the last one ${when(outage.at)}.
      ${outage.status === null ? '' : `The server answered with error ${String(outage.status)}. `}${outage.said === null
        ? ''
        : html`In its own words: ${mono(outage.said)}`}`,
  });
}

function answeringSection(snapshot: AiRuntimeSnapshot): SafeHtml {
  const { intentModel, replyModel } = snapshot.inUse.routing;
  const why = 'Known from the calls themselves, and from nothing else: that the server runs or lists its models does not mean that a model answers.';
  return section({
    title: 'Whether her models answer',
    id: 'answering',
    purpose:
      'After a failure, and only then, the model is asked for one word: after half a minute, then less often, at most every five minutes. An answer ends it by itself.',
    scope: 'all',
    rows: [
      ...(replyModel === intentModel
        ? [answeringRow(`${replyModel}, sorts and writes`, 'answers-reply', why, replyModel)]
        : [
            answeringRow(`${replyModel}, writes her replies`, 'answers-reply', why, replyModel),
            answeringRow(`${intentModel}, sorts the messages`, 'answers-intent', 'When it does not answer, the fixed rules sort instead.', intentModel),
          ]),
      answeringRow(
        `${EMBEDDING_MODEL}, checks search results and looks into documents`,
        'answers-small',
        'A small model of its own. When it does not answer she can still talk, and uses nothing from the web that was not checked.',
        SMALL_MODEL,
      ),
    ],
  });
}

function speedStatement(snapshot: AiRuntimeSnapshot, q: ModelQueueSnapshot): SafeHtml {
  const away = modelHealth.away(snapshot.inUse);
  if (away !== null) {
    return notice(
      'warn',
      `Her model has not answered since ${displayTime(new Date(away.since).toISOString())}`,
      html`${failureWords(away.part, away.reason)} She tells whoever asks her something to try again later. What is
        known about it stands <a href="#answering">below</a>.`,
    );
  }
  if (!snapshot.inUse.enabled) {
    return notice(
      'plain',
      'The language model is not in use',
      html`She answers from fixed rules, which take no time worth measuring, so there is nothing here to make
        her slow. ${snapshot.available ? '' : 'The language model is switched off for this service. '}Which of
        the two answers is chosen on <a href="/engine/runtime#mode">Runtime</a>.`,
    );
  }

  const o = q.overall;
  if (o.calls === 0) {
    return notice(
      'plain',
      q.inFlight > 0
        ? `${String(q.inFlight)} ${q.inFlight === 1 ? 'reply is' : 'replies are'} being written right now, and none was finished in the last ${String(q.windowMinutes)} minutes`
        : `No reply was written in the last ${String(q.windowMinutes)} minutes`,
      'So there is nothing to judge yet. The figures fill in as she answers. They are kept in memory and start empty after a restart.',
    );
  }

  const total = mean(o.totalMs, o.calls);
  const waited = mean(o.waitedMs, o.calls);
  const limit = snapshot.timeoutMs;
  const lead = `A reply took ${took(total)} on average over the last ${String(q.windowMinutes)} minutes (${String(o.calls)} ${o.calls === 1 ? 'reply' : 'replies'}).`;
  const runtimeLink = html`The limit, and what happens when it is passed, are on
    <a href="/engine/runtime#time-limit">Runtime</a>.`;

  if (o.failed > 0) {
    const reason = snapshot.operations.reply.lastErrorCategory;
    return notice(
      'warn',
      `${String(o.failed)} of ${String(o.calls)} replies did not come back from the model`,
      html`${lead} For each one that failed she sent her fixed line instead.
        ${reason ? html`The last reason recorded: ${reasonText(reason)}. ` : ''}${runtimeLink}`,
    );
  }
  if (limit > 0 && total >= limit * NEAR_LIMIT_SHARE) {
    return notice(
      'warn',
      'Replies are close to the time limit',
      html`${lead} A reply is given up after ${took(limit)}, so some of them will be cut off and replaced by
        her fixed line. ${runtimeLink}`,
    );
  }
  if (o.totalMs > 0 && o.waitedMs / o.totalMs >= WAITING_SHARE_WORTH_SAYING) {
    return notice(
      'warn',
      'Replies are waiting for each other',
      html`${lead} Of that, ${took(waited)} was waiting for another reply to be finished: the model server
        writes ${q.assumedParallelism === 1 ? 'one reply' : `${String(q.assumedParallelism)} replies`} at a
        time. The table per bot below shows who waits.`,
    );
  }
  return notice(
    'plain',
    `A reply takes about ${took(total)}`,
    html`${lead} Nothing failed, and replies hardly waited for each other, so nearly all of that time is the
      model writing. A shorter reply or a smaller model is what makes it faster; the model is chosen on
      <a href="/engine/routing">Routing</a>.`,
  );
}

function speedSection(snapshot: AiRuntimeSnapshot, q: ModelQueueSnapshot): SafeHtml {
  const o = q.overall;
  const sort = snapshot.operations.intent;
  const rate = modelQueue.observedCharsPerSecond();
  const none = `No reply in the last ${String(q.windowMinutes)} minutes`;

  return section({
    title: 'Why she answers slowly',
    id: 'speed',
    purpose: `An answer is two calls to the model, one after the other: the message is sorted, then the reply is written. These lines say how long each takes. Where nothing else is said, they cover the last ${String(q.windowMinutes)} minutes.`,
    scope: 'all',
    rows: [
      fact(
        'Sorting the message',
        'The first call. Average since the service started or the counts were last cleared, and the last call beside it.',
        sort.averageLatencyMs === null
          ? 'Not recorded'
          : `${took(sort.averageLatencyMs)} on average, last ${took(sort.lastLatencyMs)}`,
        { id: 'speed-sorting' },
      ),
      fact(
        'Writing the reply',
        'The second call, without the time spent waiting for another reply. This is usually the largest part.',
        o.calls === 0 ? none : `${took(mean(o.totalMs - o.waitedMs, o.calls))} on average`,
        { id: 'speed-writing' },
      ),
      fact(
        'Waiting for another reply',
        `The model server writes ${q.assumedParallelism === 1 ? 'one reply' : `${String(q.assumedParallelism)} replies`} at a time. A reply that starts while another is being written waits for it.`,
        o.calls === 0
          ? none
          : `${took(mean(o.waitedMs, o.calls))} on average, longest ${took(o.worstWaitMs)}, ${share(o.waitedMs, o.totalMs)} of the time`,
        { id: 'speed-waiting' },
      ),
      fact(
        'Replies that failed',
        'A reply that did not come back from the model in time, or came back unusable. She sent her fixed line instead.',
        o.calls === 0 ? none : `${String(o.failed)} of ${String(o.calls)}`,
        { id: 'speed-failed', ...(o.failed > 0 ? { warn: 'The reason of the last failure is under "Writing replies" below.' } : {}) },
      ),
      fact(
        'How fast she writes',
        'Measured on her own replies: the middle value of the last 15 minutes, waiting included. It needs three replies before it says anything.',
        rate === null ? 'Not enough replies yet' : `${String(Math.round(rate))} characters a second`,
        { id: 'speed-rate' },
      ),
      fact(
        'Being written right now',
        'Replies the model has been asked for and has not finished.',
        String(q.inFlight),
        { id: 'speed-now' },
      ),
      fact(
        'Replies a minute',
        'Finished replies, over the part of the 15 minutes that has passed since the first of them.',
        q.repliesPerMinute.toFixed(2),
        { id: 'speed-per-minute' },
      ),
      row({
        label: 'Time limit for one call',
        id: 'speed-limit',
        hint: 'A call that takes longer is given up and the fixed rules answer. Where the limit comes from, and what happens then, is on Runtime.',
        control: html`${val(snapshot.timeoutMs > 0 ? `${String(snapshot.timeoutMs / 1000)} seconds` : 'Not set')}${textLink('/engine/runtime#time-limit', 'Runtime')}`,
        free: true,
      }),
    ],
  });
}

/**
 * What several bots cost each other at one model (CCB-S5-001).
 *
 * It is a fact about the MODEL, not about any one bot: the model is loaded once and shared,
 * so a second bot costs no graphics memory. What it costs is waiting, and the number that
 * matters is how often one bot waited behind another.
 *
 * The split between waiting and writing is WORKED OUT and is said to be, here and not only
 * in the source. The model server reports neither figure and exposes nothing about how many
 * requests it runs at once, so the split rests on the assumption printed beside it.
 */
function perBotSection(q: ModelQueueSnapshot, botNames: Map<number, string>): SafeHtml {
  const line = (label: string, s: BotModelStats): SafeHtml => html`<tr data-bot-row>
    <th scope="row">${label}</th>
    <td class="nw">${String(s.calls)}</td>
    <td class="nw">${String(s.failed)}</td>
    <td class="nw">${String(s.queued)}</td>
    <td class="nw">${took(mean(s.waitedMs, s.calls))}</td>
    <td class="nw">${took(mean(s.totalMs - s.waitedMs, s.calls))}</td>
    <td class="nw">${took(s.worstWaitMs)}</td>
    <td class="nw">${share(s.waitedMs, s.totalMs)}</td>
  </tr>`;

  const lines = q.perBot.map((s) =>
    line(
      s.botProfileId === null
        ? 'Not tied to a bot'
        : (botNames.get(s.botProfileId) ?? `Bot ${String(s.botProfileId)}`),
      s,
    ),
  );
  if (q.perBot.length > 1) lines.push(line('All bots', q.overall));

  return section({
    title: 'Per bot',
    id: 'per-bot',
    purpose: `Replies written in the last ${String(q.windowMinutes)} minutes, by bot. A second bot costs no graphics memory, because the model is loaded once and shared. What it costs is waiting.`,
    scope: 'all',
    body: html`${lines.length > 0
        ? table(
            [
              'Bot',
              'Replies',
              'Failed',
              'Started while another was being written',
              'Average wait',
              'Average writing',
              'Longest wait',
              'Share of the time spent waiting',
            ],
            lines,
            860,
          )
        : html`<div class="cb mut" data-bot-none>
            <p>
              No reply was written in the last ${String(q.windowMinutes)} minutes. The table fills in as she
              answers; it is empty after a restart.
            </p>
          </div>`}
      <div class="cb mut">
        <p>
          Waiting and writing are worked out, not reported. The model server reports neither. They are worked
          out from how this service's own requests overlapped, on the assumption that the model server writes
          ${String(q.assumedParallelism)} at a time (${mono('OLLAMA_NUM_PARALLEL')} on its machine; the panel
          cannot read it). The counts and the total times are measured exactly. If the server really writes
          more at a time, the split is wrong and the totals are not.
        </p>
        <p>
          Letting the model server write more at a time makes replies overlap and costs graphics memory for
          each one more. If that memory is not there, the model moves to the processor and everything gets
          slower.
        </p>
      </div>`,
  });
}

function countsSection(snapshot: AiRuntimeSnapshot): SafeHtml {
  const ops = snapshot.operations;
  const line = (
    label: string,
    calls: number,
    worked: number,
    failed: number,
    average: number | null,
    rate: number | null,
  ): SafeHtml => html`<tr>
    <th scope="row">${label}</th>
    <td class="nw">${String(calls)}</td>
    <td class="nw">${String(worked)}</td>
    <td class="nw">${String(failed)}</td>
    <td class="nw">${displayRate(rate)}</td>
    <td class="nw">${took(average)}</td>
  </tr>`;
  const rateOf = (worked: number, calls: number): number | null =>
    calls > 0 ? Math.round((worked / calls) * 1000) / 10 : null;

  return section({
    title: 'Calls to the model since start',
    id: 'counts',
    purpose:
      'Counted since the service started or since the counts were last cleared. Kept in memory only. Every call that failed was answered by the fixed rules, so the two are one number.',
    scope: 'all',
    body: table(
      ['Call', 'Calls', 'Worked', 'Failed, fixed rules answered', 'Share that worked', 'Average time'],
      [
        line(
          'Sorting a message',
          ops.intent.requests,
          ops.intent.successes,
          ops.intent.failures,
          ops.intent.averageLatencyMs,
          rateOf(ops.intent.successes, ops.intent.requests),
        ),
        line(
          'Writing a reply',
          ops.reply.requests,
          ops.reply.successes,
          ops.reply.failures,
          ops.reply.averageLatencyMs,
          rateOf(ops.reply.successes, ops.reply.requests),
        ),
        line('Both', ops.summary.totalRequests, ops.summary.successes, ops.summary.failures, null, ops.summary.successRate),
      ],
      620,
    ),
  });
}

function sortingSection(snapshot: AiRuntimeSnapshot): SafeHtml {
  const m = snapshot.operations.intent;
  return section({
    title: 'Sorting messages',
    id: 'sorting',
    purpose: 'The last things recorded about the first call. No message text is kept, only the kind it was sorted as.',
    scope: 'all',
    body: factList([
      ['Model', m.model || 'None chosen'],
      ['Last call took', took(m.lastLatencyMs)],
      ['Last call that worked', displayTime(m.lastSuccessAt)],
      ['Last call that failed', displayTime(m.lastFailureAt)],
      ['Sortings a fixed check set aside', String(m.guardOverrides)],
      ['Last kind the model named', m.lastModelIntent ? mono(m.lastModelIntent) : 'Not recorded'],
      ['What it counted as after the checks', m.lastFinalIntent ? mono(m.lastFinalIntent) : 'Not recorded'],
    ]),
  });
}

function writingSection(snapshot: AiRuntimeSnapshot): SafeHtml {
  const m = snapshot.operations.reply;
  return section({
    title: 'Writing replies',
    id: 'writing',
    purpose: 'The last things recorded about the second call. No reply text is kept, only what kind of reply it was.',
    scope: 'all',
    body: factList([
      ['Model', m.model || 'None chosen'],
      ['Last call took', took(m.lastLatencyMs)],
      ['Last call that worked', displayTime(m.lastSuccessAt)],
      ['Last call that failed', displayTime(m.lastFailureAt)],
      ['Reason of the last failure', reasonText(m.lastErrorCategory)],
      ['Last kind of reply', m.lastReplyKind ? mono(m.lastReplyKind) : 'Not recorded'],
      ['How it was written', m.lastReplyMode ? mono(m.lastReplyMode) : 'Not recorded'],
    ]),
  });
}

function lastCallsSection(snapshot: AiRuntimeSnapshot, csrf: string): SafeHtml {
  const ops = snapshot.operations;
  const events = [...ops.recent].reverse();

  return section({
    title: 'The last calls',
    id: 'last-calls',
    purpose: `The newest ${String(ops.summary.activityCapacity)} at most, newest first. Each line holds the model, what was asked for, how it went and how long it took. Messages, names, what the model was told and what it wrote are never kept here.`,
    scope: 'all',
    rows: [
      row({
        label: 'Clear the counts',
        id: 'clear-counts',
        hint: 'Sets the counts since start and this list back to zero, and records that you did. The 15 minute figures at the top are not cleared; they age out by themselves.',
        control: actionForm({
          action: '/ai/telemetry/reset',
          csrf,
          label: 'Clear the counts',
          confirm: {
            ask: 'Clear the counts since start and the list of last calls? They begin again at zero.',
            yes: 'Yes, clear them',
            done: 'Cleared',
          },
        }),
      }),
    ],
    body:
      events.length > 0
        ? table(
            ['When', 'Part', 'How it went', 'What', 'Model', 'Took', 'Note'],
            events.map(
              (event) => html`<tr data-call>
                <td class="nw">${displayTime(event.at)}</td>
                <td>${PART_WORDS[event.role]}</td>
                <td>
                  ${tag(
                    OUTCOME_WORDS[event.outcome],
                    event.outcome === 'failure' || event.outcome === 'fallback' ? 'warn' : 'plain',
                  )}
                </td>
                <td>${operationText(event)}</td>
                <td>${event.model ?? ''}</td>
                <td class="nw">${event.latencyMs === null ? '' : took(event.latencyMs)}</td>
                <td>${detailText(event)}</td>
              </tr>`,
            ),
            860,
          )
        : html`<div class="cb mut" data-calls-none><p>Nothing has been recorded since the service started.</p></div>`,
  });
}

/** What a route is called in the panel: its page's name, or the address as the code writes it. */
function routeWords(route: string): SafeHtml {
  const [method = '', path = ''] = route.split(' ');
  const at = method === 'GET' ? ALL_PAGES.find((x) => x.href === path || x.tabs?.some((t) => t.href === path)) : undefined;
  const tab = at?.tabs?.find((t) => t.href === path);
  const name = at ? (tab && tab.href !== at.href ? `${at.label}, ${tab.label}` : at.label) : null;
  return html`${name === null ? '' : html`${name} `}${mono(name === null && method !== 'GET' ? route : path)}`;
}

/** How long the panel and the public pages take on this server (CCB-S6-059). */
function panelTimesSection(): SafeHtml {
  const times = timesOfTheDay();
  const shown = times.slice(0, 25);
  return section({
    title: 'How fast the panel and the public pages answer',
    id: 'page-times',
    purpose:
      'The time this server itself takes, without the way to the browser: the slowest pages and steps of the last 24 hours. Kept in memory and empty after a restart. No visitor, no address and no content is in it.',
    scope: 'all',
    body:
      shown.length === 0
        ? html`<div class="cb mut"><p>Nothing has been asked for since the service started.</p></div>`
        : html`${table(
            ['Page or step', 'How often', 'Usually', 'The slowest one in twenty', 'Questions to the database'],
            shown.map(
              (t) => html`<tr data-route-row>
                <th scope="row">${routeWords(t.route)}</th>
                <td class="nw">${String(t.count)}</td>
                <td class="nw">${took(t.median)}</td>
                <td class="nw">${took(t.slow)}</td>
                <td class="nw">${String(t.questions)}</td>
              </tr>`,
            ),
            760,
          )}${times.length > shown.length ? html`<div class="cb mut"><p>${String(times.length - shown.length)} more were faster than these.</p></div>` : ''}`,
  });
}

/* ── /engine/testing ───────────────────────────────────────────────────── */

function testingSections(snapshot: AiRuntimeSnapshot, csrf: string): SafeHtml[] {
  const probe = snapshot.probe;
  const blocked = serverBlocked(snapshot);
  const result =
    probe.ok === true ? tag('Passed', 'on') : probe.ok === false ? tag('Failed', 'warn') : tag('Never run', 'off');

  return [
    section({
      title: 'Check the chosen models',
      id: 'check',
      purpose:
        'Checks that the model that sorts and the model that writes are installed, and then asks each of them for one word. That a server lists a model does not mean that it can start it. It sends no message to any group and touches nobody\'s consent.',
      scope: 'all',
      rows: [
        row({
          label: 'Run the check',
          id: 'run-check',
          hint: 'A model that is not loaded has to be loaded first, which may take a minute. The button turns until every model has answered or two minutes are over. Switching the language model on checks only that both are installed.',
          control: actionForm({
            action: '/ai/test',
            csrf,
            label: 'Check now',
            waits: 'Waiting for the models to answer. Loading one may take a minute.',
            tone: 'primary',
            disabled: blocked !== null,
          }),
          ...(blocked ? { blocked } : {}),
        }),
        fact('Result of the last check', 'Since the service started.', html`<span data-probe-result>${result}</span>`, {
          id: 'check-result',
          ...(probe.ok === false && probe.error ? { warn: refusalText(probe.error) } : {}),
        }),
        fact('Last checked', 'When the check last ran.', displayTime(probe.at), { id: 'check-when' }),
        ...probe.answers.map((a) =>
          fact(
            a.model,
            a.roles.length === 2 ? 'Sorts the messages and writes her replies.' : a.roles[0] === 'intent' ? 'Sorts the messages.' : 'Writes her replies.',
            html`<span data-one-word="${a.model}">${tag(a.ok ? 'Answered' : 'No answer', a.ok ? 'on' : 'warn')}</span> <span class="mut">after ${took(a.latencyMs)}</span>`,
            {
              id: `check-${a.roles.join('-')}`,
              ...(a.reason === null ? {} : { warn: failureWords(a.model, a.reason) }),
            },
          ),
        ),
        fact('The list of models took', 'How long the model server needed to say which models it has.', took(probe.latencyMs), {
          id: 'check-took',
        }),
        fact(
          'Both chosen models installed',
          html`Which models are chosen is on <a href="/engine/routing">Routing</a>.`,
          probe.modelPresent === null ? 'Not checked' : probe.modelPresent ? 'Yes' : 'No',
          { id: 'check-present' },
        ),
      ],
    }),
  ];
}

/* ── /engine/privacy ───────────────────────────────────────────────────── */

function privacySections(snapshot: AiRuntimeSnapshot): SafeHtml[] {
  const place = serverPlace(snapshot.baseUrl);
  const c = snapshot.claude;

  const where = section({
    title: 'Where the model runs',
    id: 'where',
    purpose: 'What members write to her is read by a model. This is where that model is.',
    scope: 'all',
    rows: [
      fact(
        'The model server',
        html`The service refuses to start with an address that is not on this machine or on a private
          network. The address itself is on <a href="/engine/providers">Providers</a>.`,
        place === 'outside' || place === 'invalid' ? tag(serverPlaceText(snapshot.baseUrl), 'warn') : serverPlaceText(snapshot.baseUrl),
        { id: 'server-place' },
      ),
      fact(
        'A model run by somebody else',
        c === null || c.secure
          ? 'This is a secure installation: there is no way to one, no field for a key, and nobody can change that in the panel. When the model server fails, the fixed rules answer.'
          : c.on
            ? html`Claude, by Anthropic, words her answers. What is said to her goes there: the message, what was spoken with
                her in that chat since the group was told, and passages of documents you let go. Never names of members,
                never a message that was not said to her. The whole list is on <a href="/engine/routing#claude-card">Routing</a>.`
            : 'Nothing goes to one unless you enter a key for Claude and switch it on. When the model server fails, the fixed rules answer. Nothing is passed on to a model somewhere else by itself, not even as a last resort.',
        c === null || c.secure ? 'None, and none can be added' : c.on ? tag('Claude, by Anthropic', 'warn') : 'None',
        { id: 'no-cloud' },
      ),
    ],
  });

  const limits = section({
    title: 'What the model can never do',
    id: 'limits',
    purpose: 'The model reads and phrases. Everything that changes anything is done by the application, by fixed rules.',
    scope: 'all',
    rows: [
      fact(
        'Do anything by itself',
        'The first model names what a message is, the second words the reply. Only the application reads data, looks things up, sends messages or changes a setting.',
        'Never',
        { id: 'cannot-act' },
      ),
      fact(
        'Start a publication or a withdrawal',
        'A request to publish or to withdraw counts only when the fixed rules read the message the same way as the model, and the member is always asked to confirm.',
        'Never',
        { id: 'cannot-consent' },
      ),
      fact(
        'Use an ability that is switched off',
        'A kind of request that is not on the list for that bot counts as not understood, whatever the model says.',
        'Never',
        { id: 'cannot-invent' },
      ),
      fact(
        'Leave a message unanswered because it failed',
        'When a call to the model fails or takes too long, the fixed rules sort the message, and commands and facts are answered as always. Where only the model could have answered, she says that her head is out of reach, at most once in ten minutes in one group.',
        'Fixed rules step in',
        { id: 'fallback' },
      ),
    ],
  });

  const kept = section({
    title: 'What is kept about the model',
    id: 'kept',
    purpose: 'The figures and lists on the Engine pages.',
    scope: 'all',
    rows: [
      fact(
        'Messages, names, what the model was told, what it wrote',
        html`The counts and the list of last calls on <a href="/engine/telemetry">Telemetry</a> hold the
          model, what was asked for, how it went and how long it took. Nothing else.`,
        'Not kept',
        { id: 'no-content' },
      ),
      fact(
        'Where those figures are kept',
        'In the memory of the running service. They are gone after a restart and are never written to the database. Only what Claude cost is kept: a sum for each day, model and kind of call.',
        'In memory only',
        { id: 'in-memory' },
      ),
      fact(
        'Changes made on these pages',
        html`Switching the language model on or off, choosing other models and clearing the counts are each
          recorded with who did it and when. The record is on <a href="/engine/audit">Audit</a>.`,
        'Recorded',
        { id: 'recorded' },
      ),
    ],
  });

  const path = section({
    title: 'The way of a message',
    id: 'way',
    purpose: 'From a member writing to her, to her answer.',
    scope: 'all',
    body: html`<div class="cb">
      <ol class="en-steps">
        <li><strong>It arrives over SimpleX,</strong> in the group, for the bot that is in that group.</li>
        <li><strong>Fixed rules set the limits:</strong> what this bot may be asked for, and what counts as a
          request to publish.</li>
        ${c?.on
          ? html`<li><strong>Claude reads it,</strong> without names, where the fixed rules are not sure and for the wording of the
              answer.</li>`
          : html`<li><strong>The model on your own server reads it,</strong> over a private address only.</li>`}
        <li><strong>What the model returns is checked</strong> before the application accepts it.</li>
        <li><strong>The application acts.</strong> Only it can read data, ask for a confirmation or send the
          answer.</li>
      </ol>
    </div>`,
  });

  const outside = section({
    title: 'Abilities that ask an outside service',
    id: 'outside',
    purpose:
      'This page is about the language model. Some abilities ask a service on the internet when they are switched on for a bot, and their own pages say what they send.',
    scope: 'all',
    rows: [
      row({
        label: 'Web Search',
        id: 'outside-web-search',
        hint: 'A question she looks up is sent to the search provider chosen there.',
        control: textLink('/abilities/web-search', 'Web Search'),
      }),
      row({
        label: 'Crypto Prices',
        id: 'outside-crypto-prices',
        hint: 'A price question asks the price provider chosen there about the coin.',
        control: textLink('/abilities/crypto-prices', 'Crypto Prices'),
      }),
    ],
  });

  return [where, limits, kept, path, outside];
}

/* ── /engine/audit ─────────────────────────────────────────────────────── */

interface EngineChange {
  at: string;
  actor: string;
  action: string;
  details: unknown;
}

const AUDIT_ACTIONS: [action: string, plain: string, hint: string][] = [
  [
    'local-ai.toggle',
    'Language model switched on or off',
    'With the two models that were chosen at that moment.',
  ],
  ['local-ai.routing.update', 'Other models chosen', 'With the model that sorts and the model that writes.'],
  [
    'local-ai.telemetry.reset',
    'Counts cleared',
    'With how many calls had been counted, so that clearing them hides nothing.',
  ],
  ['claude.on', 'Claude switched on', 'With the two models that were chosen, after the question about your privacy page.'],
  ['claude.off', 'Claude switched off', 'Fixed rules or the local model took over.'],
  ['claude.key', 'Key for Claude entered, replaced or removed', 'Never the key, not even a part of it.'],
  ['claude.models', 'Other Claude models chosen', 'With the choice for thinking.'],
  ['claude.budget', 'Budget for Claude changed', 'With the new limits.'],
  ['claude.test', 'Connection to Claude tested', 'And whether it went well.'],
];

function changeWhat(change: EngineChange): string {
  const d = (change.details && typeof change.details === 'object' ? change.details : {}) as Record<string, unknown>;
  if (change.action === 'local-ai.toggle') {
    return d['enabled'] === true ? 'Language model switched on' : 'Switched to fixed rules only';
  }
  if (change.action === 'local-ai.routing.update') return 'Other models chosen';
  if (change.action === 'local-ai.telemetry.reset') return 'Counts cleared';
  if (change.action === 'claude.key') return `Key for Claude ${typeof d['change'] === 'string' ? d['change'] : 'changed'}`;
  const claude = AUDIT_ACTIONS.find(([action]) => action === change.action);
  if (claude) return claude[1];
  return change.action;
}

function changeNote(change: EngineChange): string {
  const d = (change.details && typeof change.details === 'object' ? change.details : {}) as Record<string, unknown>;
  const text = (key: string): string => (typeof d[key] === 'string' || typeof d[key] === 'number' ? String(d[key]) : '?');
  if (change.action === 'local-ai.toggle' || change.action === 'local-ai.routing.update') {
    return `${text('intentModel')} sorts, ${text('replyModel')} writes`;
  }
  if (change.action === 'local-ai.telemetry.reset') {
    return `${text('previousIntentRequests')} sortings, ${text('previousReplyRequests')} replies and ${text('previousActivityEvents')} list entries had been counted`;
  }
  return '';
}

function auditSections(changes: EngineChange[]): SafeHtml[] {
  const record = section({
    title: 'Changes to the engine',
    id: 'changes',
    purpose:
      'The newest 50 changes made on the Engine pages, newest first, from the record every change in this panel is written to.',
    scope: 'all',
    body:
      changes.length > 0
        ? table(
            ['When', 'What', 'Who', 'With'],
            changes.map(
              (change) => html`<tr data-engine-change>
                <td class="nw">${displayTime(change.at)}</td>
                <th scope="row">${changeWhat(change)}</th>
                <td>${change.actor}</td>
                <td class="mut">${changeNote(change)}</td>
              </tr>`,
            ),
            620,
          )
        : html`<div class="cb mut" data-engine-changes-none><p>Nothing on the Engine pages has been changed yet.</p></div>`,
  });

  const covered = section({
    title: 'What is recorded',
    id: 'covered',
    purpose: 'Each of these writes one entry, with your user name and the time.',
    scope: 'all',
    rows: [
      ...AUDIT_ACTIONS.map(([action, plain, hint]) =>
        row({
          label: plain,
          id: `recorded-${action.replace(/[^a-z]+/g, '-')}`,
          hint: html`${hint} Written as ${mono(action)}.`,
          wideText: true,
        }),
      ),
      row({
        label: 'What is never recorded',
        id: 'never-recorded',
        hint: html`What members wrote, what the model was told, and what it answered. The single calls to the
          model are not in this record either; the last of them are listed, without any text, on
          <a href="/engine/telemetry#last-calls">Telemetry</a>.`,
        wideText: true,
      }),
    ],
  });

  return [record, covered];
}

/* ── Routes ────────────────────────────────────────────────────────────── */

export function registerAi(app: FastifyInstance, ctx: ViewContext): void {
  const csrfOf = (req: { session?: { csrfToken?: string } | null }): string => req.session?.csrfToken ?? '';

  app.get<{ Querystring: AiPageQuery }>('/engine/models', async (req, reply) => {
    const snapshot = aiRuntimeSnapshot();
    const csrf = csrfOf(req);
    reply.type('text/html');
    return enginePage({
      id: 'engine:models',
      title: 'Models',
      csrf,
      query: req.query,
      head: html`<script src="/assets/admin-model-catalog.js" defer></script>`,
      body: modelsSections(snapshot, csrf),
    });
  });

  app.get<{ Querystring: AiPageQuery }>('/engine/runtime', async (req, reply) => {
    const snapshot = aiRuntimeSnapshot();
    const csrf = csrfOf(req);
    // What other code offers this page: the conversation settings that belong beside these.
    const offered = await renderSlots(ctx, 'engine:runtime', req);
    reply.type('text/html');
    return enginePage({
      id: 'engine:runtime',
      title: 'Runtime',
      csrf,
      query: req.query,
      // The structure's line names the limits only; the page's one switch is the first thing on it.
      purpose:
        'Language model or fixed rules, the time limit, the context size, and what happens when the model is slow.',
      body: [
        modeSection(snapshot, csrf),
        limitsSection(snapshot),
        contextSection(),
        reasoningSection(),
        variationSection(),
        ...offered,
      ],
    });
  });

  app.get<{ Querystring: AiPageQuery }>('/engine/routing', async (req, reply) => {
    const snapshot = aiRuntimeSnapshot();
    const csrf = csrfOf(req);
    const claude = theClaude();
    const [spent, documents] = await Promise.all([claude === null || snapshot.claude?.secure !== false ? [] : claude.spending(), listDocuments(ctx.db)]);
    const about = claudeSections(
      {
        snapshot,
        csrf,
        hasPrivacyPage: legalAddress(ctx.interaction.get().legalPages, 'privacy', 'en') !== '',
        rows: spent,
        stay: { here: documents.filter((d) => d.localOnly).length, all: documents.length },
      },
      serverBlocked(snapshot),
    );
    reply.type('text/html');
    return enginePage({
      id: 'engine:routing',
      title: 'Routing',
      csrf,
      query: req.query,
      purpose: 'Who thinks for her: fixed rules, a model of your own, or Claude. And which model sorts a message and which one writes the reply.',
      body: [about.who, ...about.rest, ...routingSections(snapshot, csrf)],
    });
  });

  app.get<{ Querystring: AiPageQuery }>('/engine/providers', async (req, reply) => {
    const snapshot = aiRuntimeSnapshot();
    reply.type('text/html');
    return enginePage({
      id: 'engine:providers',
      title: 'Providers',
      csrf: csrfOf(req),
      query: req.query,
      body: providersSections(snapshot),
    });
  });

  app.get<{ Querystring: AiPageQuery }>('/engine/hardware', async (req, reply) => {
    const snapshot = aiRuntimeSnapshot();
    reply.type('text/html');
    return enginePage({
      id: 'engine:hardware',
      title: 'Hardware',
      csrf: csrfOf(req),
      query: req.query,
      purpose: 'What the model server reports about itself, and what was measured on it by hand.',
      body: hardwareSections(snapshot),
    });
  });

  app.get<{ Querystring: AiPageQuery }>('/engine/telemetry', async (req, reply) => {
    const snapshot = aiRuntimeSnapshot();
    const csrf = csrfOf(req);
    const queue = modelQueue.snapshot();
    // Named rather than numbered: "bot 2 waited 900 ms" is a fact nobody can act on.
    const botNames = new Map(
      (await listBotOnboardingProfiles(ctx.db)).map((p) => [p.id, p.displayName]),
    );
    reply.type('text/html');
    return enginePage({
      id: 'engine:telemetry',
      title: 'Telemetry',
      csrf,
      query: req.query,
      purpose:
        'Why she answers slowly, or not at all: how long a reply takes, how long replies wait for each other, and what failed, per bot.',
      body: [
        speedStatement(snapshot, queue),
        ...(snapshot.inUse.enabled ? [answeringSection(snapshot)] : []),
        speedSection(snapshot, queue),
        perBotSection(queue, botNames),
        countsSection(snapshot),
        sortingSection(snapshot),
        writingSection(snapshot),
        lastCallsSection(snapshot, csrf),
        panelTimesSection(),
      ],
    });
  });

  app.get<{ Querystring: AiPageQuery }>('/engine/testing', async (req, reply) => {
    const snapshot = aiRuntimeSnapshot();
    const csrf = csrfOf(req);
    reply.type('text/html');
    return enginePage({
      id: 'engine:testing',
      title: 'Testing',
      csrf,
      query: req.query,
      purpose: 'Check that the chosen models are installed and really answer, before members find out.',
      body: testingSections(snapshot, csrf),
    });
  });

  app.get<{ Querystring: AiPageQuery }>('/engine/privacy', async (req, reply) => {
    const snapshot = aiRuntimeSnapshot();
    reply.type('text/html');
    return enginePage({
      id: 'engine:privacy',
      title: 'Privacy and safety',
      csrf: csrfOf(req),
      query: req.query,
      purpose: 'Where the language model runs, what it can never do, and what is kept about it.',
      body: privacySections(snapshot),
    });
  });

  app.get<{ Querystring: AiPageQuery }>('/engine/audit', async (req, reply) => {
    const { rows } = await ctx.db.query<{ at: string | Date; actor: string; action: string; details: unknown }>(
      `SELECT at, actor, action, details
         FROM audit_log
        WHERE target = 'local-ai' OR action LIKE 'local-ai.%'
        ORDER BY at DESC, id DESC
        LIMIT 50`,
    );
    const changes = rows.map(
      (r): EngineChange => ({
        at: r.at instanceof Date ? r.at.toISOString() : String(r.at),
        actor: r.actor,
        action: r.action,
        details: r.details,
      }),
    );
    reply.type('text/html');
    return enginePage({
      id: 'engine:audit',
      title: 'Audit',
      csrf: csrfOf(req),
      query: req.query,
      purpose: 'Every change made to the engine from this panel: what, when, and who.',
      body: auditSections(changes),
    });
  });

  /* The forms post where they always posted. Only where they lead afterwards is new. */

  app.post<{ Body: Record<string, unknown> }>('/ai/runtime', async (req, reply) => {
    const mode = typeof req.body['mode'] === 'string' ? req.body['mode'] : '';
    const actor = req.session?.username ?? 'unknown';

    if (mode !== 'local' && mode !== 'rules') {
      return reply.redirect('/engine/runtime?error=' + encodeURIComponent('That is not one of the two ways she can answer.'));
    }

    try {
      await setThinker(mode, actor);
      return reply.redirect('/engine/runtime?saved=1');
    } catch (error) {
      return reply.redirect('/engine/runtime?error=' + encodeURIComponent(refusalText(error)));
    }
  });

  registerClaude(app, { legalPages: () => ctx.interaction.get().legalPages, refusal: refusalText });

  app.post<{ Body: Record<string, unknown> }>('/ai/routing', async (req, reply) => {
    const intentModel = typeof req.body['intentModel'] === 'string' ? req.body['intentModel'] : '';
    const replyModel = typeof req.body['replyModel'] === 'string' ? req.body['replyModel'] : '';
    const actor = req.session?.username ?? 'unknown';

    try {
      await setAiModelRouting(intentModel, replyModel, actor);
      return reply.redirect('/engine/routing?routed=1');
    } catch (error) {
      return reply.redirect('/engine/routing?error=' + encodeURIComponent(refusalText(error)));
    }
  });

  app.post('/ai/telemetry/reset', async (req, reply) => {
    try {
      await resetAiOperationsTelemetry(req.session?.username ?? 'unknown');
      return reply.redirect('/engine/telemetry?reset=1');
    } catch (error) {
      return reply.redirect('/engine/telemetry?error=' + encodeURIComponent(refusalText(error)));
    }
  });

  app.post('/ai/test', async (_req, reply) => {
    try {
      await testAiRuntimeConnection();
      return reply.redirect('/engine/testing?tested=1');
    } catch (error) {
      // A check that finds a fault has done its work: the page is read again and shows what it found.
      if (aiRuntimeSnapshot().probe.ok === false) {
        return reply.redirect('/engine/testing?tested=failed&note=' + encodeURIComponent('Checked just now.'));
      }
      return reply.redirect('/engine/testing?error=' + encodeURIComponent(refusalText(error)));
    }
  });

  app.post('/ai/models/refresh', async (_req, reply) => {
    try {
      await refreshAiModelCatalog();
      return reply.redirect('/engine/models?refreshed=1');
    } catch (error) {
      return reply.redirect('/engine/models?error=' + encodeURIComponent(refusalText(error)));
    }
  });
}
