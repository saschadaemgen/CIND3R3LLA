/**
 * Abilities, Knowledge (CCB-S5-022, D-176; every control CCB-S5-023, D-177; the page as it
 * stands CCB-S6-035).
 *
 *   /abilities/knowledge         the documents, who may answer from them, and the settings
 *   /abilities/knowledge/finds   a question, and exactly what she would find for it
 *
 * ── ONE JOB ON ONE PAGE ──────────────────────────────────────────────────────
 *
 * "Add a document she may answer from" is three steps: put it in, see it read in, give it to
 * the bot. All three are on the first page, in that order, and the second list of the same
 * documents below them is the maintenance nobody needs for that job.
 *
 * ── WHAT IS THIS BOT'S AND WHAT IS EVERY BOT'S ───────────────────────────────
 *
 * A document is stored once. Which bot may answer from it is the one thing here that is a
 * bot's own, so it has its own section and every other section says "All bots". Whether the
 * ability is on for a bot is switched on All abilities; this page states it and links there.
 *
 * ── THE SECOND PAGE IS NOT A LUXURY ──────────────────────────────────────────
 *
 * Every number on the settings is unknowable in advance. The closeness a passage must reach
 * was shipped at 0.45 as a guess, measured to 0.55, and measured again to 0.60 (D-226) when
 * production showed noise straddling the second value. Each time the reason it could be
 * measured is that the scores are visible, so the second page shows every passage considered
 * with both of its scores and what became of it.
 */

import type { FastifyInstance } from 'fastify';
import { addButton, addPage, addScreen, type Adder } from '../panel/add.js';
import { html, page, type SafeHtml } from '../html.js';
import { fmtTime } from '../panel/clock.js';
import type { ViewContext } from '../server.js';
import {
  atWork,
  actionForm,
  factList,
  field,
  linkButton,
  notice,
  pageHead,
  row,
  section,
  table,
  tag,
  textLink,
  type Control,
  symbolFor,
} from './ui.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { resolveSelectedBot } from '../selected-bot.js';
import { enqueueJob } from '../../queue/store.js';
import {
  KNOWLEDGE_INGEST_JOB,
  knowledgeIngestKey,
} from '../../queue/jobs/knowledge-ingest.js';
import {
  deleteDocument,
  setAllDocumentsLocalOnly,
  setDocumentLocalOnly,
  listDocuments,
  listGrants,
  setDocumentState,
  setDocumentWeight,
  setGrant,
  upsertDocument,
  type KbDocument,
} from '../../db/knowledge.js';
import {
  KnowledgeService,
  checksumOf,
  contentTypeFor,
  ACCEPTED_TYPES,
} from '../../knowledge/service.js';
import { writeAudit } from '../../db/audit.js';
import { Embedder } from '../../knowledge/embed.js';
import { ingestSignature, INGEST_SETTING_KEYS } from '../../knowledge/chunk.js';
import { shouldRetrieve } from '../../knowledge/retrieval.js';
import {
  KNOWLEDGE_DEFAULTS,
  RETRIEVAL_TRIGGERS,
  type KnowledgeSettings,
  type RetrievalTrigger,
} from '../../plugins/knowledge-base/settings.js';
import { KNOWLEDGE_BASE_ID } from '../../plugins/knowledge-base/plugin.js';
import { asksForDocuments } from '../../plugins/knowledge-base/settings.js';
import { applyPluginOverrides } from '../../plugins/scope.js';
import { isPluginEnabled } from '../../plugins/registry.js';
import { switchOnStep, switchReturnTo } from './plugins.js';
import { listPluginOverridesForBot } from '../../db/plugin-overrides.js';
import { embeddingConfig } from '../../config.js';
import { EMBEDDING_MODEL, EMBEDDING_LICENCE } from '../../knowledge/embed.js';
import { failureText } from '../failure.js';

const PAGE = '/abilities/knowledge';
const FINDS = '/abilities/knowledge/finds';

/** The largest document accepted, in bytes of decoded text. */
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;

/** When she looks into her documents, in the words the page uses. */
const TRIGGER_WORDS: Record<RetrievalTrigger, string> = {
  always: 'On every question',
  explicit: 'Only when a member asks her to look',
  off: 'Never',
};

function fmtBytes(n: number): string {
  return n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} kB`;
}

function when(value: Date | string | null): string {
  if (value === null) return '';
  // Typed as text and delivered as a date by both drivers; either is read.
  return fmtTime(value);
}

/** Where a document stands, in words. */
function stateWords(d: KbDocument): string {
  switch (d.state) {
    case 'ready':
      return d.ingestedAt ? `Ready since ${when(d.ingestedAt)}` : 'Ready';
    case 'pending':
      return 'Waiting to be read in';
    case 'ingesting':
      return 'Being read in';
    default:
      return 'Reading it in failed';
  }
}

function stateTag(d: KbDocument): SafeHtml {
  if (d.state === 'ready') return tag('ready', 'on');
  if (d.state === 'failed') return tag('failed', 'warn');
  return atWork(d.state === 'pending' ? 'waiting' : 'being read in');
}

/** The line a page shows after one of its forms was posted the plain way. */
function said(q: { saved?: string; error?: string; note?: string }): SafeHtml {
  if (q.error) return notice('warn', 'Not done', q.error);
  if (q.note) return notice('ok', q.note);
  if (q.saved !== undefined) return notice('ok', 'Saved');
  return html``;
}

/**
 * A setting that is saved to an address of its own: one form inside its row. The page's save
 * bar gathers it like any other; without a script its own Save button is there.
 */
function rowForm(action: string, csrf: string, hidden: Record<string, string>, control: SafeHtml): SafeHtml {
  return html`<form method="post" action="${action}" class="bk-rf" data-save>
    <input type="hidden" name="_csrf" value="${csrf}" />
    ${Object.entries(hidden).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}" />`)}
    ${control}
    <button type="submit" class="bt b2 bt-s sa-nojs">${symbolFor('Save')}Save</button>
  </form>`;
}

/**
 * Whether the ability is on for the bot being edited. Stated, with the way to the switch:
 * the switch itself is on All abilities and nowhere else. While it is off, `step` is the
 * button that switches it on from here; when it is on, nothing of the step remains.
 */
function abilityLine(botName: string | null, on: boolean, hasGrants: boolean, step: SafeHtml | null): SafeHtml {
  if (botName === null) {
    return notice(
      'plain',
      'You are looking at all bots',
      'Whether Knowledge is on is decided per bot. Choose a bot in the top bar to see it here.',
      textLink('/abilities', 'All abilities'),
    );
  }
  if (on) {
    return notice(
      'plain',
      html`Knowledge is on for ${botName}`,
      'It is switched on and off per bot on All abilities.',
      textLink('/abilities', 'All abilities'),
    );
  }
  return notice(
    hasGrants ? 'warn' : 'plain',
    html`Knowledge is off for ${botName}`,
    hasGrants
      ? 'Documents are given to this bot, and it answers from none of them until Knowledge is switched on for it.'
      : 'Documents can be added and given here. This bot answers from none of them until Knowledge is switched on for it.',
    step === null
      ? linkButton('/abilities', 'All abilities')
      : html`<span style="display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px"
          >${step}${textLink('/abilities', 'All abilities')}</span
        >`,
  );
}

export function registerKnowledge(app: FastifyInstance, ctx: ViewContext): void {
  const { db, plugins } = ctx;

  /**
   * Whether Knowledge is on for a bot, read from THE ROWS and not from the cache (the
   * CCB-S5-011 lesson). A cold cache answers "off", so the first page after a start said
   * "Knowledge is off" for a bot it was on for, and the second said "on".
   */
  const knowledgeOn = async (botId: number | null): Promise<boolean> => {
    if (botId === null) return false;
    const overrides = await listPluginOverridesForBot(db, botId);
    return isPluginEnabled(applyPluginOverrides(plugins.getStates(), overrides), KNOWLEDGE_BASE_ID);
  };

  /**
   * A service for the console.
   *
   * Built per request rather than taken from the process-wide registration, so the page and
   * the second page work before the bot has started. It reads the same settings the reply
   * path reads, so what the operator sees here is what she will actually do.
   */
  const service = (): KnowledgeService =>
    new KnowledgeService({
      db,
      embedder: new Embedder({ config: embeddingConfig() }),
      settings: () => plugins.getKnowledge(),
      // READ-ONLY BY CONSTRUCTION. The console never ingests: uploads go on the queue, and
      // the queue handler uses the process-wide service that holds the real transaction
      // runner. Throwing here rather than passing a same-handle runner means a future edit
      // that tried to ingest from a request fails loudly instead of writing chunks through a
      // pool with no transaction around them.
      transaction: () => {
        throw new Error(
          'The console builds a read-only knowledge service. Ingest runs on the durable ' +
            'queue, which holds the transactional one.',
        );
      },
    });

  /* ── Documents ───────────────────────────────────────────────────────────── */

  app.get<{ Querystring: { saved?: string; error?: string; note?: string; bot?: string; add?: string } }>(
    PAGE,
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const botProfiles = await listBotOnboardingProfiles(db);
      const selection = resolveSelectedBot(
        botProfiles,
        req.query.bot,
        req.session?.selectedBotProfileId ?? null,
      );
      const selectedBotId = selection.selectedId;
      const botName = selection.selectedName;
      const tabQuery = selection.fromUrl ? `bot=${String(selectedBotId ?? 'shared')}` : undefined;

      const settings = plugins.getKnowledge();
      const enabledForBot = await knowledgeOn(selectedBotId);
      const documents = await listDocuments(db);
      const grants = await listGrants(db);
      const currentSignature = ingestSignature(settings);
      const grantOf = (docId: number): 'on' | 'off' | 'revoke' => {
        const g = grants.find((x) => x.documentId === docId && x.botProfileId === selectedBotId);
        return g === undefined ? 'revoke' : g.enabled ? 'on' : 'off';
      };
      const isStale = (d: KbDocument): boolean =>
        d.state === 'ready' && d.ingestSignature !== currentSignature;
      const staleCount = documents.filter(isStale).length;
      const readyCount = documents.filter((d) => d.state === 'ready').length;
      const givenHere = documents.filter((d) => grantOf(d.id) === 'on').length;

      /* Add a document. The marker is what `admin-document-upload.js` looks for; the form
         itself works with no script, because the field it sends is the visible text box. */
      const textBox: Control = {
        name: 'documentText',
        changed: false,
        wide: true,
        html: html`<span class="fw"
          ><textarea
            class="fd bk-doc"
            name="documentText"
            rows="10"
            data-document-text
            data-ctl="documentText"
            aria-label="Text of the document"
            placeholder="Paste the document here, or choose a file above and its text appears in this box."
          ></textarea
        ></span>`,
      };
      const adder: Adder = {
        id: 'add',
        label: 'Add a document',
        lead: 'Put a text in, and she can answer from it once it is read in and given to a bot. A document is stored once, for all bots.',
        page: 'abilities:knowledge',
        at: PAGE,
        action: '/ai/knowledge/upload',
        csrf,
        save: 'Add this document',
        body: html`<div data-document-upload>
          <input type="hidden" name="fileName" data-document-name value="" />
          ${row({
            label: 'Title',
            id: 'add-title',
            hint: 'Shown here, and printed under an answer she draws from it. Left empty, the name of the file is used.',
            control: field.text('title', '', { placeholder: 'What this document is' }),
          })}
          ${row({
            label: 'File',
            id: 'add-file',
            hint: html`<span data-document-status
              >Markdown or plain text (${Object.keys(ACCEPTED_TYPES).join(', ')}), up to
              ${fmtBytes(MAX_DOCUMENT_BYTES)}. Choosing one puts its text into the box below, where you
              see exactly what will be stored.</span
            >`,
            control: html`<input
              type="file"
              accept=".md,.markdown,.txt,.text"
              aria-label="File to read into the box below"
              data-document-file
            />`,
            free: true,
          })}
          <noscript>
            <div class="cb mut">
              Choosing a file needs JavaScript to read it into the box below. Without it, paste the
              text into the box: that box is what this page sends, and adding works without any script.
            </div>
          </noscript>
          ${row({
            label: 'Text of the document',
            id: 'add-text',
            hint: 'This is what is sent and stored, word for word. What is in this box is what she will be able to read.',
            control: textBox,
          })}
          <div class="cb mut"><p>
            Reading a document in happens in the background and can take minutes for a long one. It
            appears in the list at once, and she can find it when it says ready.
          </p></div>
        </div>`,
      };
      if (req.query.add !== undefined) {
        reply.type('text/html');
        return page({
          title: adder.label,
          active: 'abilities:knowledge',
          csrfToken: csrf,
          head: html`<script src="/assets/admin-document-upload.js" defer></script>`,
          body: addPage(adder, req.query.error),
        });
      }

      /* Who may answer from which document: the one thing here that is a bot's own. */
      const given = section({
        title: 'Documents this bot may answer from',
        id: 'documents',
        purpose:
          documents.length === 0
            ? 'No document is stored yet. Until one is added at the top right and given to a bot here, she finds nothing and answers as she always has.'
            : 'Every stored document, and whether this bot may answer from it. She finds a document only when it is ready and was given to the bot that is asked.',
        scope: 'bot',
        botName,
        rows: documents.map((d) =>
          row({
            label: d.title,
            id: `doc-${String(d.id)}`,
            hint: html`${stateTag(d)}
            ${d.sourceName}, ${fmtBytes(d.byteSize)},
            ${d.chunkCount === 1 ? '1 passage' : `${String(d.chunkCount)} passages`}. ${stateWords(d)}.`,
            ...(d.state === 'failed' && d.ingestError
              ? { warn: `Reading it in failed: ${d.ingestError}` }
              : isStale(d)
                ? { warn: 'Cut under earlier settings. She still finds it; read it in again below to cut it the current way.' }
                : {}),
            ...(selectedBotId === null
              ? { blocked: 'Whether a bot may answer from it is set per bot. Choose a bot in the top bar first.' }
              : {
                  free: true,
                  control: rowForm(
                    `/ai/knowledge/${String(d.id)}/grant`,
                    csrf,
                    { botProfileId: String(selectedBotId) },
                    field.select('state', grantOf(d.id), [
                      ['on', `${botName ?? 'This bot'} may answer from it`],
                      ['off', 'Given, and paused'],
                      ['revoke', 'Not given to this bot'],
                    ]).html,
                  ),
                }),
          }),
        ),
      });

      /* The same documents, for all bots: read in again, remove, and how strongly preferred. */
      const stored =
        documents.length === 0
          ? html``
          : section({
              title: 'Stored documents',
              id: 'stored',
              purpose:
                'Reading a document in again cuts it afresh under the settings below. Removing it deletes it and every passage of it, for every bot.',
              scope: 'all',
              rows: [
                row({
                  label: 'Which may go to Claude',
                  id: 'stay-all',
                  hint: `${String(documents.filter((d) => d.localOnly).length)} of ${String(documents.length)} stay here. Only matters while Claude answers for her: a document that stays here is not used then, and she says that she cannot look it up.`,
                  free: true,
                  control: html`${documents.every((d) => !d.localOnly) ? '' : actionForm({
                    action: '/ai/knowledge/stay-all',
                    csrf,
                    label: 'Let all go to Claude',
                    fields: { stay: 'no' },
                    small: true,
                    confirm: { ask: 'Let passages of every stored document go to Claude? What a bot may answer from does not change.', yes: 'Yes, all of them', done: 'Saved' },
                  })}${documents.every((d) => d.localOnly) ? '' : actionForm({
                    action: '/ai/knowledge/stay-all',
                    csrf,
                    label: 'Keep all here',
                    fields: { stay: 'yes' },
                    small: true,
                  })}`,
                }),
                ...documents.map((d) =>
                row({
                  label: d.title,
                  id: `stored-${String(d.id)}`,
                  hint: `${stateWords(d)}.${isStale(d) ? ' Cut under earlier settings.' : ''} ${d.localOnly ? 'It stays here: never given to Claude.' : 'Its passages may go to Claude.'}`,
                  free: true,
                  control: html`${actionForm({
                    action: `/ai/knowledge/${String(d.id)}/stay`,
                    csrf,
                    label: d.localOnly ? 'Let it go to Claude' : 'Keep it here',
                    fields: { stay: d.localOnly ? 'no' : 'yes' },
                    small: true,
                  })}${actionForm({
                    action: `/ai/knowledge/${String(d.id)}/reingest`,
                    csrf,
                    label: 'Read in again',
                    small: true,
                  })}${actionForm({
                    action: `/ai/knowledge/${String(d.id)}/delete`,
                    csrf,
                    label: 'Remove',
                    tone: 'danger',
                    small: true,
                    confirm: {
                      ask: `Remove "${d.title}" and every passage of it? No bot can answer from it afterwards.`,
                      yes: 'Yes, remove it',
                      done: 'Removed',
                      gone: '.rw',
                    },
                  })}`,
                }),
              )],
              advanced: documents.map((d) =>
                row({
                  label: `Preference for ${d.title}`,
                  id: `weight-of-${String(d.id)}`,
                  hint: 'Multiplies its score when the passages found are put in order: 1 is neutral, 2 puts this document ahead, 0.5 behind. It changes the order only and cannot make a passage count that does not match the question.',
                  free: true,
                  control: rowForm(
                    `/ai/knowledge/${String(d.id)}/weight`,
                    csrf,
                    {},
                    field.number('weight', d.weight, { min: 0.1, max: 10, step: 0.1 }).html,
                  ),
                }),
              ),
            });

      const looking = section({
        title: 'When she looks into her documents',
        id: 'looking',
        purpose:
          'Holds for every bot that has Knowledge on. What differs between bots is which documents each was given, above.',
        scope: 'all',
        form: { action: '/ai/knowledge/settings', csrf, hidden: { section: 'retrieval' } },
        rows: [
          row({
            label: 'When she looks',
            hint: 'On every question: she looks each time she answers in conversation, and a question that matches nothing finds nothing. Only when asked: she looks when a member says something like "check your notes". Never: the documents stay stored and given, and nothing is found.',
            control: field.select(
              'trigger',
              settings.trigger,
              RETRIEVAL_TRIGGERS.map((t) => [t, TRIGGER_WORDS[t]] as const),
              { def: KNOWLEDGE_DEFAULTS.trigger },
            ),
          }),
        ],
        advanced: [
          row({
            label: 'How closely a passage must match',
            hint: html`A number up to 1, higher is stricter. A passage whose meaning matches the question less
              than this is not handed to her, and she says she has nothing instead of using the nearest
              miss. Before moving it, try real questions under
              <a href="${FINDS}">What she would find</a>: it shows this number for every passage.`,
            control: field.number('minScore', settings.minScore, {
              min: -1,
              max: 1,
              step: 0.01,
              def: KNOWLEDGE_DEFAULTS.minScore,
            }),
          }),
          row({
            label: 'Most text handed to her for one answer',
            hint: 'When the passages found are longer than this together, whole passages are left out from the bottom of the list. No passage is ever cut short.',
            control: field.number('budgetChars', settings.budgetChars, {
              min: 200,
              max: 20000,
              unit: 'characters',
              def: KNOWLEDGE_DEFAULTS.budgetChars,
            }),
          }),
          row({
            label: 'Most passages handed to her',
            hint: 'The most that are used for one answer. The limit on text above usually ends the list first.',
            control: field.number('maxChunks', settings.maxChunks, {
              min: 1,
              max: 20,
              unit: 'passages',
              def: KNOWLEDGE_DEFAULTS.maxChunks,
            }),
          }),
          row({
            label: 'Passages considered per search',
            hint: 'Two searches run for a question, one by exact words and one by meaning. This is how many passages each returns before the two lists are merged.',
            control: field.number('candidatesPerSearch', settings.candidatesPerSearch, {
              min: 1,
              max: 100,
              unit: 'passages',
              def: KNOWLEDGE_DEFAULTS.candidatesPerSearch,
            }),
          }),
          row({
            label: 'Weight of exact words',
            hint: 'Raise it and a passage that contains the very word asked for, such as a name or a number, comes first.',
            control: field.number('keywordWeight', settings.keywordWeight, {
              min: 0,
              max: 10,
              step: 0.1,
              def: KNOWLEDGE_DEFAULTS.keywordWeight,
            }),
          }),
          row({
            label: 'Weight of meaning',
            hint: 'Raise it and a passage that says the same thing in other words comes first. The two weights decide which of the two lists leads when they are merged.',
            control: field.number('vectorWeight', settings.vectorWeight, {
              min: 0,
              max: 10,
              step: 0.1,
              def: KNOWLEDGE_DEFAULTS.vectorWeight,
            }),
          }),
        ],
      });

      const cutting = section({
        title: 'How a document is cut into passages',
        id: 'cutting',
        purpose:
          'A document is stored in passages, and she is handed whole passages. Changing a value here does not touch what is stored: documents cut the earlier way stay usable and are marked, until you read them in again.',
        scope: 'all',
        form: { action: '/ai/knowledge/settings', csrf, hidden: { section: 'ingest' } },
        rows: [
          row({
            label: 'Cut under the current settings',
            id: 'cut-state',
            hint:
              readyCount === 0
                ? 'No document is ready yet.'
                : `${String(readyCount - staleCount)} of ${String(readyCount)} ready document${readyCount === 1 ? '' : 's'}.`,
            ...(staleCount > 0
              ? {
                  warn: `${String(staleCount)} document${staleCount === 1 ? ' was' : 's were'} cut under earlier settings. She still finds ${staleCount === 1 ? 'it' : 'them'}. To cut ${staleCount === 1 ? 'it' : 'them'} the current way, use the button in the notice at the top of this page, or "Read in again" under "Stored documents".`,
                }
              : {}),
          }),
        ],
        advanced: [
          row({
            label: 'Length of a passage',
            hint: 'Shorter passages match a question more exactly and carry less of what stands around the answer. Longer ones carry more, and use up the limit on text sooner.',
            control: field.number('targetChars', settings.targetChars, {
              min: 200,
              max: 4000,
              unit: 'characters',
              def: KNOWLEDGE_DEFAULTS.targetChars,
            }),
          }),
          row({
            label: 'Repeated at the start of the next passage',
            hint: 'So that a sentence which falls on a cut can be found from either side. At most half the length of a passage.',
            control: field.number('overlapChars', settings.overlapChars, {
              min: 0,
              max: 2000,
              unit: 'characters',
              def: KNOWLEDGE_DEFAULTS.overlapChars,
            }),
          }),
          row({
            label: 'Longest passage ever stored',
            hint: 'No passage is longer than this, however the document is laid out. Never less than the length of a passage.',
            control: field.number('maxChars', settings.maxChars, {
              min: 200,
              max: 8000,
              unit: 'characters',
              def: KNOWLEDGE_DEFAULTS.maxChars,
            }),
          }),
          row({
            label: 'File each passage under its document and heading',
            hint: 'Each passage is found by a line naming its document and its heading as well as by its own words. The line is taken from the document, nothing writes it.',
            control: field.toggle('contextualPrefix', settings.contextualPrefix, {
              value: 'on',
              def: KNOWLEDGE_DEFAULTS.contextualPrefix,
            }),
          }),
        ],
      });

      const how = section({
        title: 'How she uses a document',
        id: 'how',
        purpose: 'What is kept of a document, and what reaches her of it when she answers.',
        scope: 'all',
        body: html`${factList([
          ['What is stored', 'Your text, word for word. Nothing is summarised or rewritten before it is stored.'],
          [
            'How it reaches her',
            'As reference material beside the question, never as an instruction to her. A sentence in a document cannot tell her what to do.',
          ],
          [
            'The source line under an answer',
            'Written by the panel from the passages that were handed to her. She cannot name a document she was not given.',
          ],
          [
            'What can be added',
            `Text files: ${Object.keys(ACCEPTED_TYPES).join(', ')}, up to ${fmtBytes(MAX_DOCUMENT_BYTES)}. A PDF is not accepted, because text taken out of a PDF is often garbled and would be found badly.`,
          ],
          ['Meaning is compared by', `${EMBEDDING_MODEL} (${EMBEDDING_LICENCE}), on the model server.`],
        ])}`,
      });

      const staleNotice =
        staleCount > 0
          ? notice(
              'warn',
              `${String(staleCount)} document${staleCount === 1 ? ' was' : 's were'} cut under earlier settings`,
              'She still finds them, because they are still your words correctly stored. Reading them in again cuts all of them the current way.',
              actionForm({
                action: '/ai/knowledge/reingest-all',
                csrf,
                label: staleCount === 1 ? 'Read it in again' : `Read all ${String(staleCount)} in again`,
              }),
            )
          : html``;

      reply.type('text/html');
      return page({
        title: 'Knowledge',
        active: 'abilities:knowledge',
        csrfToken: csrf,
        body: html`${pageHead('abilities:knowledge', { tab: 'documents', ...(tabQuery ? { tabQuery } : {}), add: addButton(adder) })}
        ${said(req.query)}
        ${abilityLine(
          botName,
          enabledForBot,
          givenHere > 0,
          selectedBotId === null || botName === null
            ? null
            : switchOnStep({
                pluginId: KNOWLEDGE_BASE_ID,
                botId: selectedBotId,
                botName,
                csrf,
                returnTo: switchReturnTo(selection, PAGE),
              }),
        )}
        ${staleNotice}
        ${given}${stored}${looking}${cutting}${how}${addScreen(adder)}`,
        // THE SCRIPT THE FORM IS WRITTEN FOR. Its absence was the defect: scripts are
        // included per page through `head`, this page never asked for one, and the form
        // carried a hook nothing implemented. `verify:knowledge` refuses any page whose
        // markup uses an upload hook without loading the script that implements it.
        head: html`<script src="/assets/admin-document-upload.js" defer></script>`,
        botSwitcher: { ...selection, returnTo: PAGE, scope: 'mixed' },
      });
    },
  );

  /* ── What she would find ─────────────────────────────────────────────────── */

  app.get<{ Querystring: { q?: string; bot?: string } }>(FINDS, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const botProfiles = await listBotOnboardingProfiles(db);
    const selection = resolveSelectedBot(
      botProfiles,
      req.query.bot,
      req.session?.selectedBotProfileId ?? null,
    );
    const selectedBotId = selection.selectedId;
    const botName = selection.selectedName;
    const tabQuery = selection.fromUrl ? `bot=${String(selectedBotId ?? 'shared')}` : undefined;
    const settings = plugins.getKnowledge();
    const enabledForBot = await knowledgeOn(selectedBotId);
    const question = (req.query.q ?? '').trim();
    const givenHere =
      selectedBotId === null
        ? 0
        : (await listGrants(db)).filter((g) => g.botProfileId === selectedBotId && g.enabled).length;

    let result: Awaited<ReturnType<KnowledgeService['query']>> | null = null;
    let failure: string | null = null;
    if (question && selectedBotId !== null) {
      try {
        result = await service().query(selectedBotId, question);
      } catch (error) {
        // An honest failure, not an empty table. The usual cause is the model server being
        // unreachable, and an operator staring at zero rows would read that as "nothing
        // matched" (CCB-S3-023).
        failure = failureText('asking the knowledge base', error);
      }
    }

    const ask = section({
      title: 'Ask what she would find',
      id: 'ask',
      purpose:
        'Runs the real search over the documents this bot was given, with the settings in force now. Nothing is sent to her and no answer is written, so a question can be tried as often as you like.',
      scope: 'bot',
      botName,
      body: html`<form method="get" action="${FINDS}">
        ${selection.fromUrl ? html`<input type="hidden" name="bot" value="${String(selectedBotId ?? 'shared')}" />` : ''}
        ${row({
          label: 'Question',
          id: 'question',
          hint: 'Type it exactly as a member would ask it.',
          ...(selectedBotId === null
            ? {
                blocked:
                  'What is found depends on the documents a bot was given. Choose a bot in the top bar first.',
              }
            : {}),
          control: field.text('q', question, { placeholder: 'What would a member ask?' }),
        })}
        <div class="sa"><button type="submit" class="bt b1">${symbolFor('Show what she would find')}Show what she would find</button></div>
      </form>`,
    });

    /**
     * Why nothing was considered, in the order the search itself decides it. "Nothing
     * matched" was the one sentence here, and it was untrue in three of the four cases: the
     * search is not run at all when she is set never to look, when she looks only on request
     * and was not asked, and when the message is not a question.
     */
    const whyNothing = (text: string): string => {
      const asked = asksForDocuments(text);
      if (settings.trigger === 'off') {
        return 'Nothing was looked up: "When she looks" is set to Never on the Documents tab, so she would answer without her documents.';
      }
      if (settings.trigger === 'explicit' && !asked) {
        return 'Nothing was looked up: she looks only when asked, and this message does not ask her to look into her documents. Add something like "check your notes" to it, or change "When she looks" on the Documents tab.';
      }
      if (!shouldRetrieve(text, asked)) {
        return 'Nothing was looked up: this message does not read as a question, and she looks into her documents only for a question. Type it as a member would ask it.';
      }
      return 'Nothing came back. Either this bot was given no document that is ready, or neither search matched anything. She would answer without her documents and name no source.';
    };

    const outcomeTag = (c: {
      selected: boolean;
      rejectedBecause?: string | undefined;
    }): SafeHtml =>
      c.selected
        ? tag('handed to her', 'on')
        : c.rejectedBecause === 'no-shared-word'
          ? tag('no word in common', 'off')
          : c.rejectedBecause === 'below-floor'
            ? tag('does not match closely enough', 'off')
            : c.rejectedBecause === 'over-budget'
              ? tag('no room left in the text', 'off')
              : tag('past the most passages', 'off');

    const found = result
      ? section({
          title: 'Passages considered',
          id: 'considered',
          scope: 'bot',
          botName,
          purpose:
            result.outcome.candidates.length === 0
              ? whyNothing(question)
              : html`${String(result.outcome.selected.length)} of ${String(result.outcome.candidates.length)}
                passage${result.outcome.candidates.length === 1 ? '' : 's'} would be handed to her, using
                ${String(result.outcome.charsUsed)} of ${String(settings.budgetChars)} characters.
                ${result.outcome.emptyBecauseOfFloor
                  ? html`<strong
                      >None matches the question closely enough (${String(settings.minScore)} is required), so
                      she is handed nothing and says so.</strong
                    >`
                  : ''}`,
          body:
            result.outcome.candidates.length === 0
              ? html``
              : html`${table(
                    ['Document', 'Passage', 'Exact words', 'Meaning', 'Preference', 'Combined', 'What became of it'],
                    result.outcome.candidates.map(
                      (c) => html`<tr>
                        <td>${c.documentTitle}</td>
                        <td class="mut">#${String(c.ord)}</td>
                        <td>
                          ${c.keywordRank === null
                            ? html`<span class="mut">not found</span>`
                            : `${c.keywordScore.toFixed(4)} (place ${String(c.keywordRank)})`}
                        </td>
                        <td ${c.vectorScore < settings.minScore ? html`class="mut"` : ''}>
                          ${c.vectorScore.toFixed(4)}${c.vectorRank === null ? '' : ` (place ${String(c.vectorRank)})`}
                        </td>
                        <td>${c.documentWeight.toFixed(1)}</td>
                        <td>${c.finalScore.toFixed(5)}</td>
                        <td>${outcomeTag(c)}</td>
                      </tr>`,
                    ),
                    860,
                  )}
                  <div class="cb mut">
                    Whether a passage counts is decided by the Meaning column alone, against "How closely a
                    passage must match" (now ${String(settings.minScore)}), because that number means the same
                    for every question. The Combined number only puts the passages in order, and cannot be
                    compared between two questions. Both settings are on the
                    <a href="${PAGE}#looking-advanced">Documents</a> tab.
                  </div>`,
        })
      : html``;

    const handed =
      result && result.sources.length > 0
        ? section({
            title: 'What she would be handed',
            id: 'handed',
            scope: 'bot',
            botName,
            purpose: html`The source line printed under her answer would read:
              <strong>${result.sources.join(', ')}</strong>`,
            body: html`${result.passages.map(
              (p) => html`<div class="cb">
                <p class="sm mut">${p.title}</p>
                <div class="code">${p.text}</div>
              </div>`,
            )}`,
          })
        : html``;

    reply.type('text/html');
    return page({
      title: 'What she would find',
      active: 'abilities:knowledge',
      csrfToken: csrf,
      body: html`${pageHead('abilities:knowledge', { tab: 'finds', ...(tabQuery ? { tabQuery } : {}) })}
      ${abilityLine(
        botName,
        enabledForBot,
        givenHere > 0,
        selectedBotId === null || botName === null
          ? null
          : switchOnStep({
              pluginId: KNOWLEDGE_BASE_ID,
              botId: selectedBotId,
              botName,
              csrf,
              returnTo: switchReturnTo(selection, FINDS),
            }),
      )}
      ${ask}
      ${failure
        ? notice(
            'warn',
            'The search failed',
            `${failure}. This is a fault and not an empty result. The usual cause is that the model server, which compares meaning, cannot be reached.`,
          )
        : ''}
      ${found}${handed}`,
      botSwitcher: { ...selection, returnTo: FINDS, scope: 'mixed' },
    });
  });

  /* ── Writes ──────────────────────────────────────────────────────────────── */

  const back = (q = ''): string => `${PAGE}${q}`;
  const fail = (message: string): string =>
    back(`?error=${encodeURIComponent(message)}`);
  const failAdding = (message: string): string => back(`?add=1&error=${encodeURIComponent(message)}`);

  app.post<{ Body: Record<string, unknown> }>(
    '/ai/knowledge/upload',
    // A document is text, and text is bulky once form-encoded, so this one route takes a
    // larger body than the console's default. Set here rather than globally: nothing else on
    // this surface has any business accepting megabytes.
    { bodyLimit: 12 * 1024 * 1024 },
    async (req, reply) => {
      const body = req.body ?? {};
      // THE VISIBLE FIELD, not a hidden one. The previous version read a hidden base64 field
      // that only a script could fill, and that script was never loaded on this page: the
      // field was empty, the form submitted happily, and the operator was told to choose a
      // file he had plainly chosen. See `admin-document-upload.js`.
      const text = typeof body['documentText'] === 'string' ? body['documentText'] : '';
      const filename = typeof body['fileName'] === 'string' ? body['fileName'] : '';
      const title = (typeof body['title'] === 'string' ? body['title'] : '').trim();

      if (text.trim() === '') {
        // TRUTHFUL, AND IT DOES NOT BLAME THE OPERATOR. "Choose one and try again" sent him
        // to repeat the one thing that had already worked. This says what actually arrived
        // and what to do, and it reads correctly whether he chose nothing, chose a file the
        // browser could not read, or has JavaScript switched off.
        return reply.redirect(
          failAdding(
            'No document text arrived, so nothing was stored. If you chose a file, your ' +
              'browser did not read it into the text box: paste the document into that box ' +
              'directly, which is the field this page sends.',
          ),
        );
      }

      // The format follows the filename when the chooser supplied one, and is markdown
      // otherwise: pasted text has no extension to read, and both accepted types are text.
      const contentType = filename ? contentTypeFor(filename) : 'text/markdown';
      if (contentType === null) {
        return reply.redirect(
          failAdding(
            `"${filename}" is not a format this accepts. Markdown and plain text only: ` +
              `${Object.keys(ACCEPTED_TYPES).join(', ')}. PDF is deliberately not accepted.`,
          ),
        );
      }

      const byteLength = Buffer.byteLength(text, 'utf8');
      if (byteLength > MAX_DOCUMENT_BYTES) {
        return reply.redirect(
          failAdding(
            `That document is ${fmtBytes(byteLength)}, over the ` +
              `${fmtBytes(MAX_DOCUMENT_BYTES)} limit. Nothing was stored.`,
          ),
        );
      }
      // A NUL byte means this is not text, whatever the extension said. Refused rather than
      // stored, because binary stored as text produces chunks that look like text and
      // retrieve like noise, and it would make the row unsearchable by grep for anybody
      // reading a dump of it later.
      if (text.includes('\u0000')) {
        return reply.redirect(
          failAdding('That document contains binary data rather than text, so it was not stored.'),
        );
      }

      try {
        const stored = await upsertDocument(db, {
          title: title || filename || 'Untitled',
          sourceName: filename || 'upload',
          contentType,
          body: text,
          checksum: checksumOf(text),
        });
        if (stored.alreadyStored) {
          return reply.redirect(
            back('?note=' + encodeURIComponent('That exact text is already stored, so nothing was read in again.')),
          );
        }
        await enqueueJob(db, KNOWLEDGE_INGEST_JOB, {
          idempotencyKey: knowledgeIngestKey(stored.id),
          lane: 'bulk',
          payload: { documentId: stored.id },
        });
        return reply.redirect(
          back(
            '?note=' +
              encodeURIComponent(
                'Added. It is being read in. Once it says ready, give it to a bot here and she can answer from it.',
              ),
          ),
        );
      } catch (error) {
        return reply.redirect(failAdding(failureText('changing the knowledge base', error)));
      }
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/ai/knowledge/:id/grant',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const rawBot = (req.body ?? {})['botProfileId'];
      const botProfileId = Number.parseInt(typeof rawBot === 'string' ? rawBot : '', 10);
      const state = (req.body ?? {})['state'];
      if (!Number.isSafeInteger(id) || !Number.isSafeInteger(botProfileId)) {
        return reply.redirect(fail('That named no document or no bot, so nothing was changed.'));
      }
      const enabled = state === 'on' ? true : state === 'off' ? false : null;
      try {
        await setGrant(db, id, botProfileId, enabled);
      } catch (error) {
        return reply.redirect(fail(failureText('changing the knowledge base', error)));
      }
      return reply.redirect(back(`?saved=1&bot=${String(botProfileId)}`));
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/ai/knowledge/:id/weight',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const rawWeight = (req.body ?? {})['weight'];
      const weight = Number.parseFloat(typeof rawWeight === 'string' ? rawWeight : '1');
      if (!Number.isSafeInteger(id)) return reply.redirect(fail('No document was named.'));
      await setDocumentWeight(db, id, weight);
      return reply.redirect(back('?saved=1'));
    },
  );

  // Whether passages may be given to a model run by somebody else (CCB-S6-066).
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/ai/knowledge/:id/stay', async (req, reply) => {
    const id = Number.parseInt(req.params.id, 10);
    const stay = (req.body ?? {})['stay'];
    if (!Number.isSafeInteger(id) || (stay !== 'yes' && stay !== 'no')) return reply.redirect(fail('No document was named.'));
    await setDocumentLocalOnly(db, id, stay === 'yes');
    await writeAudit(db, req.session?.username ?? 'unknown', 'knowledge.stay', String(id), { staysHere: stay === 'yes' });
    return reply.redirect(back('?saved=1'));
  });
  app.post<{ Body: Record<string, unknown> }>('/ai/knowledge/stay-all', async (req, reply) => {
    const stay = (req.body ?? {})['stay'];
    if (stay !== 'yes' && stay !== 'no') return reply.redirect(fail('That is not one of the two choices.'));
    const changed = await setAllDocumentsLocalOnly(db, stay === 'yes');
    await writeAudit(db, req.session?.username ?? 'unknown', 'knowledge.stay', 'all', { staysHere: stay === 'yes', changed });
    return reply.redirect(back('?saved=1'));
  });

  const enqueueIngest = async (documentId: number): Promise<void> => {
    // Back to `pending` first, so the list says what is happening. Without this a re-ingest
    // of a ready document looks like nothing happened until it finishes.
    await setDocumentState(db, documentId, 'pending', { error: null });
    await enqueueJob(db, KNOWLEDGE_INGEST_JOB, {
      idempotencyKey: `${knowledgeIngestKey(documentId)}:${String(Date.now())}`,
      lane: 'bulk',
      payload: { documentId },
    });
  };

  app.post<{ Params: { id: string } }>(
    '/ai/knowledge/:id/reingest',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isSafeInteger(id)) return reply.redirect(fail('No document was named.'));
      await enqueueIngest(id);
      return reply.redirect(back('?note=' + encodeURIComponent('It is being read in again.')));
    },
  );

  app.post('/ai/knowledge/reingest-all', async (req, reply) => {
    const settings = plugins.getKnowledge();
    const current = ingestSignature(settings);
    const stale = (await listDocuments(db)).filter(
      (d) => d.state === 'ready' && d.ingestSignature !== current,
    );
    for (const d of stale) await enqueueIngest(d.id);
    return reply.redirect(
      back(
        '?note=' +
          encodeURIComponent(
            `${String(stale.length)} document${stale.length === 1 ? ' is' : 's are'} being read in again.`,
          ),
      ),
    );
  });

  app.post<{ Params: { id: string } }>(
    '/ai/knowledge/:id/delete',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isSafeInteger(id)) return reply.redirect(fail('No document was named.'));
      const removed = await deleteDocument(db, id);
      return reply.redirect(
        back(
          '?note=' +
            encodeURIComponent(
              removed
                ? 'Removed, with every passage it had. She can find nothing of it any more.'
                : 'That document was already gone.',
            ),
        ),
      );
    },
  );

  app.post<{ Body: Record<string, unknown> }>(
    '/ai/knowledge/settings',
    async (req, reply) => {
      const body = req.body ?? {};
      const section = typeof body['section'] === 'string' ? body['section'] : '';
      const actor = req.session?.username ?? 'unknown';

      // Only the fields of the section that was submitted. Posting the whole settings object
      // from one form would let the retrieval form silently rewrite the ingest values it
      // never rendered, which is how a store gets cut two ways without anybody choosing it.
      const keys: (keyof KnowledgeSettings)[] =
        section === 'ingest'
          ? [...INGEST_SETTING_KEYS]
          : ['trigger', 'candidatesPerSearch', 'maxChunks', 'keywordWeight', 'vectorWeight', 'minScore', 'budgetChars'];

      const next: Record<string, unknown> = {};
      for (const key of keys) {
        if (key === 'contextualPrefix') {
          // An unchecked checkbox posts nothing, so absence is false rather than unset.
          next[key] = body[key] === 'on';
          continue;
        }
        if (key in body) next[key] = body[key];
      }

      try {
        const { ingestChanged } = await plugins.saveKnowledge(next, actor);
        const stale = ingestChanged
          ? (await listDocuments(db)).filter(
              (d) => d.state === 'ready' && d.ingestSignature !== ingestSignature(plugins.getKnowledge()),
            ).length
          : 0;
        return reply.redirect(
          back(
            '?note=' +
              encodeURIComponent(
                ingestChanged
                  ? `Saved. ${String(stale)} document${stale === 1 ? ' is' : 's are'} now cut the earlier way. ` +
                      `She still finds ${stale === 1 ? 'it' : 'them'}, until you read ${stale === 1 ? 'it' : 'them'} in again.`
                  : 'Saved. It holds from the next question on, and no document is read in again.',
              ),
          ),
        );
      } catch (error) {
        return reply.redirect(fail(failureText('changing the knowledge base', error)));
      }
    },
  );
}
