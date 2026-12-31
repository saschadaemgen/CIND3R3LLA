/**
 * Character, Personality (CCB-S4-029, D-133; rebuilt in sections under CCB-S6-035): who a bot
 * is, and the dials that decide how strongly it shows.
 *
 * ── WHAT THE OPERATOR CAN SEE HERE, AND WHY IT MATTERS ───────────────────────
 *
 * A slider that renders but does not change behaviour is the failure to avoid. Each dial
 * therefore shows, under the thumb, the sentence the model is given at that value, read
 * from the same table the prompt is built from. The whole text that results is one page
 * on: "What she is told" assembles it for the saved values.
 *
 * The fixed line under the permissiveness dial is rendered too, and it is NOT a control. It
 * is not editable here, because it is not a setting of this page: the sentences are laws of
 * the Book.
 *
 * ── ONE FORM, TWO SECTIONS ───────────────────────────────────────────────────
 *
 * The handler takes the texts and the five dials in ONE request, and a request without the
 * dials would put them back to the middle. So both sections belong to one form: the first
 * section holds it, the dials in the second name it with `form=`.
 */

import type { FastifyInstance } from 'fastify';
import {
  AXIS_DEFINITIONS,
  AXIS_MAX,
  AXIS_MIN,
  BASE_CHARACTER_MAX_CHARS,
  DEFAULT_ORIGIN,
  DEFAULT_PERSONALITY,
  DEFAULT_VOICE_EXAMPLES,
  ORIGIN_MAX_CHARS,
  VOICE_EXAMPLES_MAX_CHARS,
  PERSONALITY_AXES,
  VERBOSITY_BUDGET_CHARS,
  bandFor,
  referenceFor,
  replyCharBudget,
  type PersonalityAxis,
} from '../../interaction/personality.js';
import {
  listBotOnboardingProfiles,
  updateBotPersonality,
  type BotOnboardingProfile,
} from '../../profiles/bot-onboarding.js';
import { invalidateBotPersonality } from '../../profiles/bot-personality.js';
import { listPromptRules } from '../../db/prompt-rules.js';
import { oldTexts, type OldText } from '../../db/text-history.js';
import { ceilingRuleTexts, type PromptRuleSet } from '../../interaction/prompt-rules.js';
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { field, flash, fmtDate, linkButton, notice, pageHead, row, section, textLink, type Control, symbolFor } from './ui.js';
import { resolveSelectedBot } from '../selected-bot.js';
import { failureText } from '../failure.js';

/** The id the two sections share, so the dials belong to the form of the first one. */
const FORM_ID = 'personality';

interface PersonalityQuery {
  /** Which bot profile is being edited. Defaults to the one chosen in the top bar. */
  bot?: string;
  saved?: string;
  error?: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The profile the page is editing.
 *
 * The caller resolves it through `resolveSelectedBot` (CCB-S5-011), so this only has to turn
 * an id into a row and fall back to the first bot.
 */
function selectedProfile(
  profiles: BotOnboardingProfile[],
  requested: number | null,
): BotOnboardingProfile | null {
  if (profiles.length === 0) return null;
  return profiles.find((profile) => profile.id === requested) ?? profiles[0]!;
}

/**
 * One dial: the slider, its value, and the sentence she is given at that value.
 *
 * The readout needs the same band text the prompt uses, so it is handed over as data rather
 * than written a second time in the page script. One source, two readers.
 */
function dial(axis: PersonalityAxis, value: number): Control {
  const definition = AXIS_DEFINITIONS[axis];
  const def = DEFAULT_PERSONALITY[axis];
  const bands = JSON.stringify(definition.bands.map((band) => [band.upTo, band.guidance]));
  const anchored = referenceFor(axis, value).at;

  return {
    name: axis,
    wide: true,
    changed: value !== def,
    defaultText: `${String(def)} of ${String(AXIS_MAX)}`,
    html: html`<div class="dial" data-personality-axis="${axis}">
      <div class="dial-top">
        <input
          id="axis-${axis}"
          class="dial-in"
          type="range"
          name="${axis}"
          form="${FORM_ID}"
          min="${String(AXIS_MIN)}"
          max="${String(AXIS_MAX)}"
          step="1"
          value="${String(value)}"
          data-default="${String(def)}"
          data-ctl="${axis}"
          aria-label="${definition.label}, ${String(AXIS_MIN)} to ${String(AXIS_MAX)}"
          aria-describedby="axis-${axis}-told"
          data-personality-bands="${bands}"
        />
        <span class="dial-num"
          ><output class="dial-val" for="axis-${axis}" data-personality-value>${String(value)}</output
          ><span class="un">of ${String(AXIS_MAX)}</span></span
        >
      </div>
      <div class="dial-ends" aria-hidden="true">
        <span>${String(AXIS_MIN)}: ${definition.lowLabel}</span>
        <span>${String(AXIS_MAX)}: ${definition.highLabel}</span>
      </div>
      <p class="dial-told" id="axis-${axis}-told">
        <span class="mut">She is told:</span>
        <span data-personality-guidance>${bandFor(axis, value).guidance}</span>
      </p>
      <details class="dial-ex" data-dz>
        <summary class="tb">
          <span>How that sounds when ${definition.situation}</span>
          <svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>
        </summary>
        <div class="dzc">
          <div>
            <ul class="dial-refs">
              ${definition.references.map(
                (reference) =>
                  html`<li>
                    <span class="dial-at">At ${String(reference.at)}</span>
                    <span
                      >"${reference.reply}"${reference.at === anchored
                        ? html` <span class="mut">(the example she is given at the saved value)</span>`
                        : ''}</span
                    >
                  </li>`,
              )}
            </ul>
          </div>
        </div>
      </details>
    </div>`,
  };
}

/** What a dial's row says under its name. Verbosity is the one that also moves a limit. */
function dialHint(axis: PersonalityAxis, value: number): string {
  const summary = AXIS_DEFINITIONS[axis].summary;
  if (axis !== 'verbosity') return summary;
  const lowest = VERBOSITY_BUDGET_CHARS[0] ?? replyCharBudget(AXIS_MIN);
  const highest = VERBOSITY_BUDGET_CHARS[VERBOSITY_BUDGET_CHARS.length - 1] ?? replyCharBudget(AXIS_MAX);
  return (
    `${summary} It also sets the longest reply she may write: from ${String(lowest)} characters at ` +
    `${String(AXIS_MIN)} to ${String(highest)} at ${String(AXIS_MAX)}, and ${String(replyCharBudget(value))} at the saved value. ` +
    'It changes nothing else. In a busy group a high value is a long message every time somebody speaks to her.'
  );
}

function characterSection(active: BotOnboardingProfile, csrf: string): SafeHtml {
  const personality = active.personality;
  return section({
    title: 'Who she is',
    id: 'character',
    purpose:
      'Her character, her history and the way she talks, in your own words. They stand in front of everything else she is told, with every message. A change holds from her next reply, with no restart.',
    scope: 'bot',
    botName: active.displayName,
    form: { action: '/ai/personality', csrf, hidden: { id: active.id }, id: FORM_ID, save: 'Save personality' },
    rows: [
      row({
        label: 'Character',
        hint: html`Who she is, in a few sentences. Up to ${String(BASE_CHARACTER_MAX_CHARS)} characters, given to her at the top of
          every conversation. Left empty she has no character of her own and speaks from the dials alone.`,
        control: field.area('baseCharacter', personality.baseCharacter, {
          rows: 5,
          maxlength: BASE_CHARACTER_MAX_CHARS,
          placeholder: 'Who she is, in your own words.',
          def: DEFAULT_PERSONALITY.baseCharacter,
          defText: 'empty',
        }),
      }),
      row({
        label: 'Origin',
        hint: html`Her story: what she is, where she came from, what she likes. Up to
          ${String(ORIGIN_MAX_CHARS)} characters. She knows it all the time and is told not to recite it. She may not
          invent a past, so this is where a true one comes from, and what stands here has to be true. Left empty she
          has no history to draw on.`,
        control: field.area('origin', personality.origin, {
          rows: 14,
          maxlength: ORIGIN_MAX_CHARS,
          mono: true,
          placeholder: 'What she is and where she came from.',
          def: DEFAULT_ORIGIN,
          defText: 'the history a new bot starts with',
        }),
      }),
      row({
        label: 'How she talks',
        hint: html`Examples she learns her voice from: one to a line, what somebody wrote and what she answered. Up to
          ${String(VOICE_EXAMPLES_MAX_CHARS)} characters. They shape how she sounds more than any description. She never
          sends one of them. A small model of your own is given the first ones only.`,
        control: field.area('voiceExamples', personality.voiceExamples, {
          rows: 14,
          maxlength: VOICE_EXAMPLES_MAX_CHARS,
          mono: true,
          placeholder: '"hello" - "Hey. Still up, or up already?"',
          def: DEFAULT_VOICE_EXAMPLES,
          defText: 'a set of examples to start from',
        }),
      }),
    ],
  });
}

function dialsSection(active: BotOnboardingProfile): SafeHtml {
  const personality = active.personality;
  return section({
    title: 'How strongly it shows',
    id: 'dials',
    purpose: html`${String(PERSONALITY_AXES.length)} dials from ${String(AXIS_MIN)} to ${String(AXIS_MAX)}. They shape
      free conversation and her answers to a nickname. They do not reach the fixed replies: what she says when
      somebody publishes, asks for a count or a price is worded on
      <a href="/character/voice">Voice and texts</a>, and consent is never reworded by a dial.`,
    scope: 'bot',
    botName: active.displayName,
    rows: PERSONALITY_AXES.map((axis) =>
      row({
        label: AXIS_DEFINITIONS[axis].label,
        hint: dialHint(axis, personality[axis]),
        control: dial(axis, personality[axis]),
      }),
    ),
    body: html`<div class="sa sa-nojs">
      <button type="submit" class="bt b1" form="${FORM_ID}">${symbolFor('Save personality')}Save personality</button>
    </div>`,
  });
}

/**
 * The limit, stated where an operator dialling permissiveness to 10 will read it.
 *
 * Rendered from the same registry records the prompt is assembled from (CCB-S4-039), so
 * this section cannot drift into describing a boundary the code does not send. The count is
 * read off the records rather than written into the copy, for the same reason.
 */
function ceilingSection(rules: PromptRuleSet): SafeHtml {
  const lines = ceilingRuleTexts(rules);
  return section({
    title: 'The limit no dial moves',
    id: 'limit',
    purpose: html`Permissiveness scales how far she goes below a fixed line. It does not move the line, and no value
      of it can. These ${String(lines.length)} sentences are given to her in every conversation, at every dial
      value, and also when no character is written at all.`,
    scope: 'all',
    aside: textLink('/character/book?q=ceiling.', 'These laws in the Book'),
    body: html`<div class="cb">
      <ul class="limit-lines">
        ${lines.map((line) => html`<li>${line}</li>`)}
      </ul>
    </div>`,
  });
}

function toldSection(active: BotOnboardingProfile, fromUrl: boolean): SafeHtml {
  const href = `/character/told${fromUrl ? `?bot=${String(active.id)}` : ''}#voice`;
  return section({
    title: 'The text this makes',
    id: 'told',
    purpose:
      'What the character, the origin, the examples and the dials above turn into when they are handed to the model. It is read on a page of its own and changed here.',
    scope: 'bot',
    botName: active.displayName,
    rows: [
      row({
        label: 'What she is told',
        hint: 'Her voice as the model is given it, built from the saved values: the character, the origin in full and the sentence of every dial.',
        control: linkButton(href, 'Read it'),
      }),
    ],
  });
}

const SUBJECT: Readonly<Record<string, string>> = { character: 'Character', origin: 'Origin', 'voice-examples': 'How she talks', dials: 'Dials', 'about-herself': 'About herself, all bots' };
const subjectOf = (s: string): string => SUBJECT[s] ?? (s.startsWith('mood:') ? `Mood ${s.slice(5).replace(/-/g, ' ')}, all bots` : s);

/** What stood there before, to read and to copy. Nothing is ever put back unasked. */
function earlierSection(active: BotOnboardingProfile, old: readonly OldText[]): SafeHtml {
  return section({
    title: 'Earlier texts',
    id: 'earlier',
    purpose: 'What a text said before it was changed, newest first. To have one back, copy it into its field and save.',
    scope: 'This bot, and what is the same for all',
    body: html`<div class="cb">
      ${old.map(
        (o) => html`<details class="dial-ex" data-dz id="earlier-${String(o.id)}">
          <summary class="tb">
            <span>${subjectOf(o.subject)}, until ${fmtDate(o.changedAt)}</span>
            <svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>
          </summary>
          <div class="dzc"><div><pre class="code told-text">${o.text}</pre></div></div>
        </details>`,
      )}
    </div>`,
  });
}

export function registerAiPersonality(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: PersonalityQuery }>('/character/personality', async (req, reply) => {
    const profiles = await listBotOnboardingProfiles(ctx.db);
    // Read here rather than from the cached service, so the page shows the registry as it is
    // in the database it is looking at.
    const rules = await listPromptRules(ctx.db);
    const selection = resolveSelectedBot(
      profiles,
      req.query.bot,
      req.session?.selectedBotProfileId ?? null,
    );
    const csrf = req.session?.csrfToken ?? '';
    const active = selectedProfile(profiles, selection.selectedId);
    reply.type('text/html');

    const old = active ? await oldTexts(ctx.db, active.id) : [];
    const body = active
      ? html`${characterSection(active, csrf)}${dialsSection(active)}${ceilingSection(rules)}${toldSection(
          active,
          selection.fromUrl,
        )}${old.length > 0 ? earlierSection(active, old) : ''}`
      : notice(
          'warn',
          'There is no bot yet',
          'A personality belongs to a bot. Create one first, and give it a base character while you are there.',
          linkButton('/engine/bot-setup?new=1', 'Create a bot'),
        );

    return page({
      title: 'Personality',
      active: 'character:personality',
      csrfToken: csrf,
      head: html`<script src="/assets/admin-personality.js" defer></script>`,
      // The top bar names the bot and switches it (CCB-S5-011): one control for one choice,
      // the same on every page, and the session remembers it.
      botSwitcher: { ...selection, returnTo: '/character/personality' },
      body: html`${pageHead('character:personality')}${flash(req.query)}${body}`,
    });
  });

  app.post<{ Body: Record<string, unknown> }>('/ai/personality', async (req, reply) => {
    const id = Number.parseInt(text(req.body['id']), 10);
    const back = Number.isSafeInteger(id) && id > 0 ? `?bot=${id}` : '';

    try {
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('No bot profile was selected.');

      await updateBotPersonality(
        ctx.db,
        id,
        // The axes arrive as strings from range inputs. `updateBotPersonality`
        // normalizes and clamps, so a tampered value is bounded rather than fatal, and
        // the DDL refuses anything that somehow gets past that.
        {
          baseCharacter: text(req.body['baseCharacter']),
          origin: text(req.body['origin']),
          voiceExamples: text(req.body['voiceExamples']),
          sharpness: text(req.body['sharpness']),
          verbosity: text(req.body['verbosity']),
          warmth: text(req.body['warmth']),
          humor: text(req.body['humor']),
          permissiveness: text(req.body['permissiveness']),
        },
        req.session?.username ?? 'unknown',
      );

      // The reply path caches the personality, so the save has to say so. Without this
      // an operator would move a slider, talk to her, and hear the old voice.
      invalidateBotPersonality();

      return reply.redirect(`/character/personality${back}${back ? '&' : '?'}saved=1`);
    } catch (error) {
      return reply.redirect(
        `/character/personality${back}${back ? '&' : '?'}error=` +
          encodeURIComponent(failureText('saving her character', error)),
      );
    }
  });
}
