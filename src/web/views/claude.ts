/**
 * Engine, Routing: who thinks for her, and everything about Claude (CCB-S6-066, D-334 to D-337).
 *
 * The key goes in and never comes out: the page knows its last four characters. In a secure
 * installation there is one sentence here and no field.
 */

import type { FastifyInstance } from 'fastify';
import { claudeChanged, setThinker, type AiRuntimeSnapshot, type Thinker } from '../../interaction/ai-runtime.js';
import { CLAUDE, CLAUDE_CARD, CLAUDE_MODELS, claudeName, costOf, dollars, ORDINARY, READ_ON, TAKES_OVER, type ClaudeModel } from '../../interaction/claude/catalog.js';
import type { SpendingRow } from '../../interaction/claude/budget.js';
import { BUDGET_MOST, ClaudeSettingError, DEFAULTS, MOST_OF_IT, theClaude, type ClaudeSnapshot, type ClaudeThinker } from '../../interaction/claude/service.js';
import { failureWords, MODEL_FAILURE_WORDS, type ModelFailure } from '../../interaction/model-health.js';
import { legalAddress, type LegalPages } from '../../interaction/legal-pages.js';
import { html, type SafeHtml } from '../html.js';
import { actionForm, field, fmtDate, row, section, tag, textLink } from './ui.js';

export interface ClaudePageData {
  snapshot: AiRuntimeSnapshot;
  csrf: string;
  hasPrivacyPage: boolean;
  rows: SpendingRow[];
  /** Documents that stay here, of all she has. */
  stay: { here: number; all: number };
}

const money = (micro: number): string => {
  const d = dollars(micro);
  return d === 0 ? '0 US dollars' : d < 0.01 ? 'less than 0.01 US dollars' : `${d.toFixed(2)} US dollars`;
};

/** What 1000 answers cost: from her own figures once there are enough, before that from an ordinary one. */
export function perThousand(model: ClaudeModel, rows: readonly SpendingRow[]): { text: string; measured: boolean } {
  const own = rows.find((r) => r.model === model && r.purpose === 'reply');
  const measured = own !== undefined && own.calls >= 20;
  const micro = measured ? (own.month / own.calls) * 1000 : costOf(model, ORDINARY) * 1000;
  const d = dollars(micro);
  return { text: `${d < 1 ? d.toFixed(2) : d < 10 ? d.toFixed(1) : String(Math.round(d))} US dollars for 1000 answers`, measured };
}

/* ── Who thinks for her ──────────────────────────────────────────────────── */

function whoSection(d: ClaudePageData, blockedLocal: SafeHtml | null): SafeHtml {
  const { snapshot, csrf } = d;
  const c = snapshot.claude;
  const claude = theClaude();
  const inUse = (who: Thinker): SafeHtml => html`<span data-thinker="${who}">${tag('In use', 'on')}</span>`;
  const missing = c && !c.secure && claude ? claude.missing(d.hasPrivacyPage) : [];
  const elsewhere: Record<string, SafeHtml> = {
    'the address of your privacy page': html`<a href="/publishing/consent#legal-pages">the address of your privacy page</a>`,
  };
  return section({
    title: 'Who thinks for her',
    id: 'who-thinks',
    purpose: 'Who words her answers, and who helps to understand a message. It holds from the next message on. What happens to a message is decided by fixed rules in every case.',
    scope: 'all',
    rows: [
      row({
        label: 'Fixed rules',
        id: 'think-rules',
        hint: 'No model is asked. She does what the rules know, and answers with her fixed lines.',
        control:
          snapshot.thinker === 'rules'
            ? inUse('rules')
            : actionForm({
                action: '/ai/thinker',
                csrf,
                label: 'Use fixed rules',
                fields: { who: 'rules' },
                confirm: { ask: 'Let the fixed rules answer for every bot? No model is asked until you choose one again.', yes: 'Yes, fixed rules', done: 'Switched' },
              }),
      }),
      row({
        label: 'Local model',
        id: 'think-local',
        hint: 'A model on a machine of your own. Nothing leaves your network.',
        control:
          snapshot.thinker === 'local'
            ? inUse('local')
            : actionForm({
                action: '/ai/thinker',
                csrf,
                label: 'Use the local model',
                fields: { who: 'local' },
                disabled: blockedLocal !== null,
                waits: 'Asking the model server ...',
              }),
        ...(blockedLocal && snapshot.thinker !== 'local' ? { blocked: blockedLocal } : {}),
      }),
      c === null || c.secure
        ? row({
            label: 'A model of somebody else',
            id: 'think-claude',
            hint: 'This is a secure installation: local model only. It is fixed in the environment of the service, and nobody can change it here.',
            wideText: true,
          })
        : row({
            label: 'Claude',
            id: 'think-claude',
            hint: 'The large models of Anthropic, over the internet, paid by your own account there. What is said to her goes there without the name of the member. If Claude does not answer, the fixed rules do.',
            control: c.on
              ? inUse('claude')
              : actionForm({
                  action: '/ai/thinker',
                  csrf,
                  label: 'Use Claude',
                  fields: { who: 'claude' },
                  tone: 'primary',
                  disabled: missing.length > 0,
                  confirm: {
                    ask: 'Does your privacy page name Anthropic? Before her first answer she tells each group once that her answers are worded there.',
                    yes: 'Yes, it names Anthropic',
                    done: 'Switched on',
                  },
                }),
            ...(!c.on && missing.length > 0
              ? { blocked: html`Still missing: ${missing.map((m, i) => html`${i > 0 ? (i === missing.length - 1 ? ' and ' : ', ') : ''}${elsewhere[m] ?? m}`)}.` }
              : {}),
          }),
    ],
  });
}

/* ── The key ─────────────────────────────────────────────────────────────── */

const reasonWords = (model: ClaudeModel, reason: string | null): string =>
  reason === null ? '' : Object.hasOwn(MODEL_FAILURE_WORDS, reason) ? failureWords(model, reason as ModelFailure) : reason;

function connectionSection(c: ClaudeSnapshot, csrf: string): SafeHtml {
  return section({
    title: 'Connection to Claude',
    id: 'claude-connection',
    purpose: 'The key belongs to your account at the Claude Console. It is stored encrypted and never shown again.',
    scope: 'all',
    form: { action: '/ai/claude/key', csrf, save: c.hasKey ? 'Replace the key' : 'Save the key' },
    rows: [
      row({
        label: c.hasKey ? 'Replace the key' : 'Key',
        id: 'claude-key',
        hint: html`Make one at <a href="https://platform.claude.com/settings/keys" rel="noopener noreferrer" target="_blank">platform.claude.com</a>
          and paste it here, and nowhere else. ${c.hasKey ? html`Stored now: one that ends in <span class="mono" data-last-four>${c.lastFour}</span>.` : 'It begins with sk-ant-.'}`,
        control: field.text('key', '', { type: 'password', placeholder: c.hasKey ? 'Stored' : 'None' }),
        ...(c.keyLost ? { warn: 'The stored key cannot be read any more, because the secret of the service was changed. Enter it again.' } : {}),
      }),
    ],
  });
}

/** What can be done with the key that is stored. A section of its own: each button is a form of its own. */
function storedSection(c: ClaudeSnapshot, csrf: string): SafeHtml | null {
  if (!c.hasKey) return null;
  const t = c.test;
  return section({
    title: 'The stored key',
    id: 'claude-stored',
    purpose: 'Whether it works, and the way to take it away.',
    scope: 'all',
    rows: [
      row({
        label: 'Test the connection',
        id: 'claude-test',
        hint: 'Sends one harmless sentence of ours to each of the two chosen models. It costs less than a cent.',
        control: actionForm({ action: '/ai/claude/test', csrf, label: 'Test the connection', waits: 'Asking Claude ...' }),
        ...(t === null && c.testedAt === null ? { warn: 'Not tested yet. Claude cannot be switched on before.' } : {}),
      }),
      ...(t === null
        ? [c.testedAt === null ? null : row({ label: 'Last test', id: 'claude-tested', hint: 'It went well.', control: html`${fmtDate(c.testedAt)}` })]
        : t.lines.map((l) =>
            row({
              label: claudeName(l.model),
              id: `claude-tested-${l.model}`,
              hint: l.ok ? html`It said: ${l.said ?? ''}` : reasonWords(l.model, l.reason),
              control: html`${tag(l.ok ? 'Answers' : 'No answer', l.ok ? 'on' : 'warn')} ${(l.ms / 1000).toFixed(1)} s${l.ok ? html`, ${money(l.micro)}` : ''}`,
            }),
          )),
      row({
        label: 'Remove the key',
        id: 'claude-key-remove',
        hint: 'Claude is switched off with it. At the Claude Console the key stays valid until you delete it there.',
        control: actionForm({
          action: '/ai/claude/key/remove',
          csrf,
          label: 'Remove the key',
          tone: 'danger',
          confirm: { ask: 'Remove the key? Claude stops answering for her, and the fixed rules go on.', yes: 'Yes, remove it', done: 'Removed' },
        }),
      }),
    ],
  });
}

/* ── The models ──────────────────────────────────────────────────────────── */

const ABOUT: Record<ClaudeModel, string> = {
  'claude-fable-5-2': 'the cleverest',
  'claude-opus-5-6': 'very clever, half the price',
  'claude-sonnet-5-6': 'good and quick',
  'claude-haiku-5-5': 'the quickest and cheapest',
};

function modelsSection(c: ClaudeSnapshot, rows: readonly SpendingRow[], csrf: string): SafeHtml {
  const short = (m: ClaudeModel): string => claudeName(m).replace('Claude ', '');
  const options = CLAUDE_MODELS.map((m): [string, string] => [m, `${short(m)}: ${perThousand(m, rows).text}`]);
  const measured = CLAUDE_MODELS.some((m) => perThousand(m, rows).measured);
  return section({
    title: 'Which Claude does what',
    id: 'claude-models',
    purpose: 'All three are saved together and hold from the next message.',
    scope: 'all',
    form: { action: '/ai/claude/models', csrf, save: 'Save' },
    rows: [
      row({
        label: 'Writes her answers',
        id: 'claude-reply-model',
        hint: html`${CLAUDE_MODELS.map((m) => `${short(m)}: ${ABOUT[m]}. `)}From ${String(MOST_OF_IT * 100)} per cent of the month's budget on ${claudeName(TAKES_OVER)} takes over from Fable by itself.
          ${measured ? 'The price is what her own answers cost this month, where there were at least 20.' : 'The price is about right for an ordinary answer, and becomes her own figure after 20.'}`,
        control: field.select('replyModel', c.replyModel, options, { def: DEFAULTS.replyModel }),
        ...(c.on && c.writes !== c.replyModel ? { warn: `Most of this month's budget is used, so ${claudeName(c.writes)} writes at the moment.` } : {}),
      }),
      row({
        label: 'How long it thinks about a question',
        id: 'claude-effort',
        hint: 'Small talk is always answered quickly. This is for a question with something to work out: why and how, a comparison, an argument, a document or web results in front of her, a long message. More thinking is slower and costs more.',
        control: field.select('effort', c.effort, [['low', 'Briefly'], ['medium', 'As long as it needs'], ['high', 'Thoroughly']], { def: DEFAULTS.effort }),
      }),
      row({
        label: 'Sorts messages',
        id: 'claude-sort-model',
        hint: 'Asked only where the fixed rules are not sure what a message wants. It names the kind and can do nothing. A yes to publishing is read by the fixed rules alone.',
        control: field.select('sortModel', c.sortModel, CLAUDE_MODELS.map((m): [string, string] => [m, claudeName(m)]), { def: DEFAULTS.sortModel }),
      }),
    ],
  });
}

/* ── The money ───────────────────────────────────────────────────────────── */

function budgetSection(c: ClaudeSnapshot, rows: readonly SpendingRow[], csrf: string): SafeHtml {
  const PURPOSE = { reply: ['answer', 'answers'], sort: ['message sorted', 'messages sorted'], test: ['test', 'tests'] } as const;
  return section({
    title: 'Budget for Claude',
    id: 'claude-budget',
    purpose: 'Required before Claude can be switched on. Before each call the highest possible cost is counted, and corrected afterwards. When a limit is reached the fixed rules answer.',
    scope: 'all',
    // The save bar comes with a change. A suggestion that is taken as it stands is none, so it has a button.
    form: { action: '/ai/claude/budget', csrf, save: 'Save the budget', ...(c.perDay === null ? { action_only: true } : {}) },
    rows: [
      row({
        label: 'At most in a day',
        id: 'claude-per-day',
        hint: 'A day begins at midnight where the service runs.',
        control: field.number('perDay', c.perDay ?? DEFAULTS.perDay, { min: 0.5, max: BUDGET_MOST, step: 0.5, unit: 'US dollars', def: DEFAULTS.perDay }),
        ...(c.perDay === null ? { warn: 'A suggestion. It holds once you have saved it.' } : {}),
      }),
      row({
        label: 'At most in a month',
        id: 'claude-per-month',
        hint: 'By calendar month. Your credit at Anthropic may begin on another day.',
        control: field.number('perMonth', c.perMonth ?? DEFAULTS.perMonth, { min: 0.5, max: BUDGET_MOST, step: 0.5, unit: 'US dollars', def: DEFAULTS.perMonth }),
      }),
      row({
        label: 'Answers for one member in an hour',
        id: 'claude-per-hour',
        hint: 'So that one person cannot use up the budget.',
        control: field.number('perHour', c.perHour, { min: 1, max: DEFAULTS.perHour, unit: 'at most', def: DEFAULTS.perHour }),
      }),
    ],
    body: html`${row({
      label: 'Spent today',
      id: 'claude-spent-today',
      hint: `${String(c.spent.answersToday)} answer${c.spent.answersToday === 1 ? '' : 's'}. No text of a message is kept with it.`,
      control: html`<span data-spent-today>${money(c.spent.today)}</span>`,
      ...(c.usedUp === 'day' ? { warn: "Today's budget is used up. The fixed rules answer until midnight." } : {}),
    })}${row({
      label: 'Spent this month',
      id: 'claude-spent-month',
      hint: rows.length === 0 ? 'Nothing yet.' : html`${rows.map((r, i) => html`${i > 0 ? '; ' : ''}${CLAUDE[r.model as ClaudeModel]?.name ?? r.model}, ${String(r.calls)} ${PURPOSE[r.purpose][r.calls === 1 ? 0 : 1]}: ${money(r.month)}`)}.`,
      control: html`<span data-spent-month>${money(c.spent.month)}</span>`,
      ...(c.usedUp === 'month' ? { warn: "This month's budget is used up. The fixed rules answer until the next month." } : {}),
    })}`,
  });
}

/* ── What to know ────────────────────────────────────────────────────────── */

function cardSection(d: ClaudePageData): SafeHtml {
  return section({
    title: 'What to know about Claude',
    id: 'claude-card',
    purpose: `Read on Anthropic's own pages on ${READ_ON}. It is your account, so its settings decide where they differ.`,
    scope: 'all',
    rows: [
      ...CLAUDE_CARD.map((line) =>
        row({
          label: line.label,
          id: `claude-${line.id}`,
          hint: html`${line.text} <a href="${line.source}" rel="noopener noreferrer" target="_blank">Read it there</a>`,
          wideText: true,
        }),
      ),
      row({
        label: 'What is sent',
        id: 'claude-sent',
        hint: 'Her laws and her character, the message that was said to her, what was spoken with her in this chat since the group was told, passages of documents you let go, and results of a web search.',
        wideText: true,
      }),
      row({
        label: 'What is never sent',
        id: 'claude-never-sent',
        hint: 'The names of members (they become "member A"), their ids and pictures, messages that were not said to her, notes on members, anything about consent, invitation links, and documents that stay here.',
        wideText: true,
      }),
      row({
        label: 'Documents that stay here',
        id: 'claude-documents',
        hint:
          d.stay.all === 0
            ? 'She has no documents.'
            : d.stay.here === 0
              ? 'Passages of every document may go to Claude.'
              : 'Asked about something that stands only in one of these, she says that she cannot look it up here. Which of them may go is decided document by document.',
        control: textLink('/abilities/knowledge#stored', d.stay.all === 0 ? 'Documents' : `${String(d.stay.here)} of ${String(d.stay.all)}`),
      }),
    ],
  });
}

/** The parts of the page that are about Claude, and the choice above them. */
export function claudeSections(d: ClaudePageData, blockedLocal: SafeHtml | null): { who: SafeHtml; rest: (SafeHtml | null)[] } {
  const c = d.snapshot.claude;
  return {
    who: whoSection(d, blockedLocal),
    rest: c === null || c.secure ? [] : [connectionSection(c, d.csrf), storedSection(c, d.csrf), modelsSection(c, d.rows, d.csrf), budgetSection(c, d.rows, d.csrf), cardSection(d)],
  };
}

/* ── The routes ──────────────────────────────────────────────────────────── */

export const CLAUDE_DONE: Record<string, [string, string]> = {
  key: ['Saved', 'The key is stored. Test the connection next.'],
  removed: ['Removed', 'The key is gone from here, and Claude is off.'],
  models: ['Saved', 'It holds from the next message.'],
  budget: ['Saved', 'It holds from the next message.'],
  tested: ['Tested', 'Both models answered. Time and cost stand below.'],
  thinker: ['Switched', 'It holds from the next message, without a restart.'],
};

export function registerClaude(app: FastifyInstance, o: { legalPages: () => LegalPages; refusal: (error: unknown) => string }): void {
  const back = (what: string, at: string): string => `/engine/routing?claude=${what}#${at}`;
  const not = (error: unknown): string =>
    '/engine/routing?error=' + encodeURIComponent(error instanceof ClaudeSettingError ? error.message : o.refusal(error));
  const text = (body: Record<string, unknown>, name: string): string => (typeof body[name] === 'string' ? body[name] : '');
  const claude = (): ClaudeThinker => {
    const it = theClaude();
    if (it === null) throw new ClaudeSettingError('Claude is not part of this service.');
    return it;
  };

  app.post<{ Body: Record<string, unknown> }>('/ai/thinker', async (req, reply) => {
    const who = text(req.body, 'who');
    const actor = req.session?.username ?? 'unknown';
    try {
      if (who !== 'rules' && who !== 'local' && who !== 'claude') throw new ClaudeSettingError('That is not one of the three who can think for her.');
      // The question is the condition: without its yes nothing is switched on, whoever sent the form.
      await setThinker(who, actor, { privacyNamed: text(req.body, 'confirmed') === 'yes', hasPrivacyPage: legalAddress(o.legalPages(), 'privacy', 'en') !== '' });
      return await reply.redirect(back('thinker', 'who-thinks'));
    } catch (error) {
      return reply.redirect(not(error));
    }
  });

  const step = (path: string, what: string, at: string, run: (body: Record<string, unknown>, actor: string) => Promise<unknown>): void => {
    app.post<{ Body: Record<string, unknown> }>(path, async (req, reply) => {
      try {
        await run(req.body ?? {}, req.session?.username ?? 'unknown');
        claudeChanged();
        return await reply.redirect(back(what, at));
      } catch (error) {
        return reply.redirect(not(error));
      }
    });
  };
  step('/ai/claude/key', 'key', 'claude-stored', (b, actor) => claude().setKey(text(b, 'key'), actor));
  step('/ai/claude/key/remove', 'removed', 'claude-connection', (_b, actor) => claude().removeKey(actor));
  step('/ai/claude/models', 'models', 'claude-models', (b, actor) => claude().setModels({ replyModel: text(b, 'replyModel'), sortModel: text(b, 'sortModel'), effort: text(b, 'effort') }, actor));
  step('/ai/claude/budget', 'budget', 'claude-budget', (b, actor) =>
    claude().setBudget({ perDay: Number(text(b, 'perDay').replace(',', '.') || Number.NaN), perMonth: Number(text(b, 'perMonth').replace(',', '.') || Number.NaN), perHour: Number(text(b, 'perHour') || Number.NaN) }, actor));

  app.post('/ai/claude/test', async (req, reply) => {
    try {
      const result = await claude().test(req.session?.username ?? 'unknown');
      // What it found stands on the page, and a fault it found is a check that did its work.
      return await reply.redirect(result.ok ? back('tested', 'claude-stored') : '/engine/routing?tested=failed#claude-stored');
    } catch (error) {
      return reply.redirect(not(error));
    }
  });
}
