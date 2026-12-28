/**
 * Abilities: every ability with its switch, and the pages of Web Search and Crypto Prices
 * (CCB-S3-004 §0, per bot since CCB-S5-021, in sections since CCB-S6-035).
 *
 * ── WHOSE SWITCH IS IT ───────────────────────────────────────────────────────
 *
 * An ability is on or off PER BOT, and that switch stands in one place: the All abilities
 * page. A bot with no setting of its own follows the setting for all bots, which stands on
 * the same page in its own section. Everything else about an ability, its provider, its key,
 * its limits, holds for all bots and stands on the ability's own page, where every section
 * says so. An ability's own page shows the state as a line with a link to the switch, never
 * a second switch.
 *
 * ── THE ROWS, NOT THE CACHE ──────────────────────────────────────────────────
 *
 * The per-bot state is read from the override ROWS on every render rather than from
 * `PluginService`'s cache. `statesFor` answers with the shared states on a cache miss, which
 * is right for the reply path and exactly wrong here: `kickRefreshFor` is fire-and-forget,
 * so the first request for any bot would render the deployment's capabilities under that
 * bot's name. That is the defect CCB-S5-011 found on the Interaction page and this page is
 * built with it already known.
 *
 * API KEYS ARE WRITE-ONLY. The form shows whether a key is set, never the key.
 * Submitting with the field blank keeps the stored key; clearing is an explicit
 * switch. Nothing here ever renders or logs a key value.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { addButton, addPage, addScreen, type Adder } from '../panel/add.js';
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { resolveSelectedBot, type SelectedBot } from '../selected-bot.js';
import { listAllPluginOverrides, listPluginOverridesForBot } from '../../db/plugin-overrides.js';
import { applyPluginOverrides, describePluginScopes, ENABLED_KEY } from '../../plugins/scope.js';
import { captureCounts } from '../../capture/room-service.js';
import { CAPTURE_ID } from '../../plugins/capture/plugin.js';
import { getPlugin, isPluginEnabled, listPlugins, type PluginDefinition } from '../../plugins/registry.js';
import { WEB_SEARCH_ID } from '../../plugins/web-search/plugin.js';
import { DEFAULT_INTERACTION } from '../../interaction/settings.js';
import { webSearchDiagnostics } from '../../plugins/web-search/service.js';
import {
  SEARCH_PROVIDERS,
  SEARCH_PROVIDER_NOTES,
  WEB_SEARCH_DEFAULTS,
  describeWebSearchKey,
} from '../../plugins/web-search/settings.js';
import {
  actionForm,
  factList,
  field,
  flash,
  fmtDate,
  notice,
  pageHead,
  row,
  section,
  table,
  tag,
  type Control,
  symbolFor,
} from './ui.js';
import { CRYPTO_PRICES_ID } from '../../plugins/crypto-prices/plugin.js';
import {
  DEFAULT_CRYPTO_PRICES,
  PROVIDER_ORDER_DEFAULT,
  providerKeyStatus,
} from '../../plugins/crypto-prices/settings.js';
import { CryptoPriceService, type PinCheck } from '../../plugins/crypto-prices/service.js';
import { providerHealth, recentFailures, type AttemptOutcome } from '../../plugins/crypto-prices/attempts.js';
import { deleteMapping, listMappings, updateMapping, upsertMapping } from '../../db/asset-mappings.js';
import { failureText } from '../failure.js';

/** How a pin came about, in the operator's words (CCB-S6-026). */
const PIN_ORIGIN: Record<string, string> = {
  seed: 'Seed, shipped with her',
  manual: 'Set by you',
  'member-choice': 'Chosen by a member',
  resolved: 'Written by a lookup',
};
const pinUsed = (at: string | null): string => (at === null ? 'Never' : fmtDate(at));

/* ── What an ability is called here, and where its own page is ───────────── */

/**
 * The name, the one line and the page of every ability the panel knows.
 *
 * The registry's own description is written for a list of plugins and runs to two or three
 * sentences; a row has one line. An ability registered later and not placed here is shown
 * with the registry's own name and description, so it cannot be missing from the page.
 */
const ABILITY_COPY: Record<string, { name: string; line: string; href: string }> = {
  'web-search': {
    name: 'Web Search',
    line: 'Looks a question up on the web when a member asks her to, and names the sources.',
    href: '/abilities/web-search',
  },
  'crypto-prices': {
    name: 'Crypto Prices',
    line: 'Answers price and conversion questions, every symbol pinned to one coin.',
    href: '/abilities/crypto-prices',
  },
  music: {
    name: 'Music',
    line: 'Plays tracks from the playlists this bot was given, when asked or on a rhythm you set.',
    href: '/abilities/music',
  },
  'music-uploads': {
    name: 'Member uploads',
    line: 'A member sends an MP3 and asks her to make it playable. She sends it back as a player and does not keep it.',
    href: '/abilities/music/storage#member-uploads',
  },
  'knowledge-base': {
    name: 'Knowledge',
    line: 'Answers from documents you give her, and says which document an answer came from.',
    href: '/abilities/knowledge',
  },
  'channel-bridge': {
    name: 'Channel Bridge',
    line: 'Brings posts from a SimpleX channel into a group, each one naming its channel.',
    href: '/abilities/channel-bridge',
  },
  welcome: {
    name: 'Welcome',
    line: 'Greets a member once when they join a group, with text you write.',
    href: '/conversation/welcome',
  },
  capture: {
    name: 'Archive capture',
    line: 'Whether this bot may record what is said in the rooms it is in.',
    href: '/publishing/archive/rooms',
  },
};

function abilityCopy(def: PluginDefinition): { name: string; line: string; href: string } {
  return ABILITY_COPY[def.id] ?? { name: def.name, line: def.description, href: def.adminPath };
}

/** The address of an ability's switch on the All abilities page. */
export function abilitySwitchHref(pluginId: string): string {
  return `/abilities#ability-${pluginId}`;
}

/** The last of several values sent under one name: a hidden "off" in front of a switch. */
function lastOf(value: unknown): unknown {
  return Array.isArray(value) ? (value as unknown[])[value.length - 1] : value;
}

/**
 * Where "Switch it on" may come back to: an address of this panel and nothing else. One leading
 * slash followed by a letter (so never `//host`), a plain path, at most the bot the page was
 * opened for, at most an anchor.
 */
const SWITCH_RETURN = /^(\/[a-z][a-z0-9/-]*)(\?bot=[0-9]{1,9})?(#[A-Za-z0-9_-]+)?$/;

/**
 * The address a "Switch it on" step comes back to, with a word added to its query.
 * `null` for anything that is not a plain address of this panel.
 */
function switchReturn(value: unknown, word: string): string | null {
  if (typeof value !== 'string') return null;
  const m = SWITCH_RETURN.exec(value);
  if (!m) return null;
  return `${m[1] ?? ''}${m[2] ? `${m[2]}&` : '?'}${word}${m[3] ?? ''}`;
}

/** The page a state row stands on, as the address its step comes back to. */
export function switchReturnTo(selection: SelectedBot, pagePath: string, anchor?: string): string {
  const bot = selection.fromUrl && selection.selectedId !== null ? `?bot=${String(selection.selectedId)}` : '';
  return `${pagePath}${bot}${anchor ? `#${anchor}` : ''}`;
}

/**
 * The step that switches an ability on for one bot, from the page about that ability.
 *
 * It is a STEP and not a second setting: it is offered only while the ability is off for the
 * bot, it posts to the same address the switch on All abilities posts to, and when the ability
 * is on nothing of it remains. The switch stays on All abilities.
 */
export function switchOnStep(opts: {
  pluginId: string;
  botId: number;
  botName: string;
  csrf: string;
  returnTo: string;
}): SafeHtml {
  return actionForm({
    action: `/plugins/${opts.pluginId}/toggle-bot`,
    csrf: opts.csrf,
    label: `Switch it on for ${opts.botName}`,
    fields: { botProfileId: opts.botId, state: 'on', returnTo: opts.returnTo },
    tone: 'primary',
    small: true,
  });
}

/** Where a state row stands, so that its step can come back to it. */
export interface StateRowStep {
  csrf: string;
  /** The page's own address, without query. */
  page: string;
  /** The anchor of the section the row is in. */
  anchor: string;
  /**
   * The row stands inside another form. A form cannot hold a form, so the button is tied to a
   * form of its own by id and the caller renders `after` outside the section.
   */
  detached?: boolean;
}

/**
 * Whether one ability is on for the bot being edited, as a row with a link to its switch.
 *
 * The switch itself stands on the All abilities page and nowhere else; an ability's own page
 * says the state and leads there. While the ability is off for the bot, the row also carries
 * the step that switches it on, so somebody who came to set the ability up does not have to
 * leave the page to make it do anything.
 */
export async function abilityStateRow(
  ctx: ViewContext,
  selection: SelectedBot,
  pluginId: string,
  whenOff?: string,
  step?: StateRowStep,
): Promise<SafeHtml> {
  return (await abilityStateParts(ctx, selection, pluginId, whenOff, step)).row;
}

/** The same row, with what must be rendered outside the section when the step is detached. */
export async function abilityStateParts(
  ctx: ViewContext,
  selection: SelectedBot,
  pluginId: string,
  whenOff?: string,
  step?: StateRowStep,
): Promise<{ row: SafeHtml; after: SafeHtml }> {
  const def = getPlugin(pluginId);
  const name = def ? abilityCopy(def).name : pluginId;
  const shared = ctx.plugins.getStates();
  const sharedOn = isPluginEnabled(shared, pluginId);
  if (selection.selectedId === null) {
    return {
      row: row({
        label: `${name} for all bots`,
        id: `state-${pluginId}`,
        hint: `${sharedOn ? 'On' : 'Off'} for every bot that has no setting of its own.`,
        control: html`${tag(sharedOn ? 'On' : 'Off', sharedOn ? 'on' : 'off')}
          <a class="tb" style="margin-left:auto" href="/abilities#all-${pluginId}">Change it on All abilities</a>`,
        free: true,
      }),
      after: html``,
    };
  }
  // THE ROWS, NOT THE CACHE. See the module header.
  const overrides = await listPluginOverridesForBot(ctx.db, selection.selectedId);
  const isOn = isPluginEnabled(applyPluginOverrides(shared, overrides), pluginId);
  const ownsIt = overrides.some((o) => o.pluginId === pluginId && o.key === ENABLED_KEY);
  const bot = selection.selectedName ?? 'this bot';
  // The step, only while it is off. Inside another form it is a button tied to its own form.
  const offer = !isOn && step !== undefined;
  const formId = `switch-on-${pluginId}`;
  const returnTo = step ? switchReturnTo(selection, step.page, step.anchor) : '';
  const button = !offer
    ? html``
    : step.detached
      ? html`<button type="submit" form="${formId}" class="bt b1 bt-s">Switch it on for ${bot}</button>`
      : switchOnStep({ pluginId, botId: selection.selectedId, botName: bot, csrf: step.csrf, returnTo });
  const after =
    offer && step.detached
      ? html`<form method="post" action="/plugins/${pluginId}/toggle-bot" id="${formId}" hidden>
          <input type="hidden" name="_csrf" value="${step.csrf}" />
          <input type="hidden" name="botProfileId" value="${String(selection.selectedId)}" />
          <input type="hidden" name="state" value="on" />
          <input type="hidden" name="returnTo" value="${returnTo}" />
        </form>`
      : html``;
  return {
    row: row({
      label: `${name} for ${bot}`,
      id: `state-${pluginId}`,
      hint: html`${isOn ? 'On' : 'Off'}.
      ${ownsIt
        ? `${bot} has its own setting for this.`
        : `${bot} follows the setting for all bots.`}${!isOn && whenOff ? ` ${whenOff}` : ''}`,
      control: html`${tag(isOn ? 'On' : 'Off', isOn ? 'on' : 'off')}${button}
        <a class="tb" style="${offer ? '' : 'margin-left:auto'}" href="${abilitySwitchHref(pluginId)}"
          >${offer ? 'All abilities' : 'Change it on All abilities'}</a
        >`,
      free: true,
    }),
    after,
  };
}

/** The bot a page is editing, through the one resolver every page uses. */
export async function selectedBotFor(ctx: ViewContext, req: FastifyRequest): Promise<SelectedBot> {
  const profiles = await listBotOnboardingProfiles(ctx.db);
  const bot = (req.query as { bot?: string } | undefined)?.bot;
  return resolveSelectedBot(profiles, bot, req.session?.selectedBotProfileId ?? null);
}

const ago = (at: number | undefined): string => {
  if (at === undefined) return 'never';
  const secs = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (secs < 60) return `${String(secs)} seconds ago`;
  if (secs < 3600) return `${String(Math.round(secs / 60))} minutes ago`;
  return `${String(Math.round(secs / 3600))} hours ago`;
};

// Said in the operator's terms, not the wire's. "Rejected the key" is the one an operator
// can actually act on, and it used to be invisible.
const OUTCOME_LABEL: Record<AttemptOutcome, string> = {
  ok: 'answered',
  'not-found': 'does not know it',
  unauthorized: 'rejected the key',
  throttled: 'slowed us down',
  'skipped-rate-limit': 'skipped, our own limit',
  'skipped-no-id': 'skipped, no name for this coin there',
  unreachable: 'could not be reached',
  'bad-response': 'answer could not be used',
};

/** What a provider's terms ask of whoever shows its data. Checked against the terms. */
const PROVIDER_TERMS: Record<string, string> = {
  coingecko:
    'Its terms ask for the credit "Powered by CoinGecko" wherever its data is shown; she adds it to the replies it served. Works without a key.',
  coinmarketcap:
    'Its terms ask for "Data provided by CoinMarketCap.com", and its free plan is licensed for personal use: showing its data to a group may need a paid plan. Check your plan before you use it. Needs a key.',
  dexscreener: 'Asks for no credit and needs no key. It finds a coin by its chain and contract.',
};

const PROVIDER_NAME: Record<string, string> = {
  coingecko: 'CoinGecko',
  coinmarketcap: 'CoinMarketCap',
  dexscreener: 'Dexscreener',
  brave: 'Brave',
  serper: 'Serper',
};
const providerName = (name: string): string => PROVIDER_NAME[name] ?? name;

export function registerPlugins(app: FastifyInstance, ctx: ViewContext): void {
  const { plugins, db } = ctx;

  /* ── All abilities ───────────────────────────────────────────────────── */

  app.get<{ Querystring: { saved?: string; error?: string; bot?: string } }>('/abilities', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';

    // WHICH BOT this page is editing (CCB-S5-021), through the one resolver every
    // settings page uses: the URL when it names a bot, otherwise the session's standing
    // choice, otherwise the first bot.
    const botProfiles = await listBotOnboardingProfiles(db);
    const selection = resolveSelectedBot(botProfiles, req.query.bot, req.session?.selectedBotProfileId ?? null);
    const selectedBotId = selection.selectedId;
    const botName = selection.selectedName;

    const shared = plugins.getStates();
    // THE ROWS, NOT THE CACHE. See the module header.
    const overrides = selectedBotId === null ? [] : await listPluginOverridesForBot(db, selectedBotId);
    const effective = applyPluginOverrides(shared, overrides);
    const deviates = new Set(overrides.filter((o) => o.key === ENABLED_KEY).map((o) => o.pluginId));

    const allOverrides = await listAllPluginOverrides(db);
    const scopes = describePluginScopes(allOverrides, botProfiles.length);
    const nameOf = (id: number): string => botProfiles.find((b) => b.id === id)?.displayName ?? `bot ${String(id)}`;

    const perBotRows =
      selectedBotId === null
        ? []
        : listPlugins().map((def) => {
            const copy = abilityCopy(def);
            const isOn = isPluginEnabled(effective, def.id);
            const sharedOn = isPluginEnabled(shared, def.id);
            const ownsIt = deviates.has(def.id);
            const toggle = field.toggle('state', isOn, { value: 'on', label: `${copy.name} for ${botName ?? 'this bot'}` });
            const counts = def.id === CAPTURE_ID ? captureCounts(selectedBotId) : null;
            return row({
              label: copy.name,
              id: `ability-${def.id}`,
              hint: html`${copy.line}
              ${ownsIt
                ? `${botName ?? 'This bot'} has its own setting for this.`
                : `Follows the setting for all bots, which is ${sharedOn ? 'on' : 'off'}.`}
              ${counts
                ? html`On means this bot may record, not that it does: a room has one recording bot. It records
                    ${String(counts.capturing)} of the ${String(counts.rooms)} room(s) it is in. Which bot records
                    which room is under <a href="/publishing/archive/rooms">Rooms and bots</a>.`
                : ''}`,
              free: true,
              control: html`<form method="post" action="/plugins/${def.id}/toggle-bot" data-save class="ab-f">
                  <input type="hidden" name="_csrf" value="${csrf}" />
                  <input type="hidden" name="botProfileId" value="${String(selectedBotId)}" />
                  <input type="hidden" name="state" value="off" />
                  ${toggle.html}
                  <button type="submit" class="bt b2 bt-s ab-nojs">${symbolFor('Save')}Save</button>
                </form>
                ${ownsIt
                  ? html`<form method="post" action="/plugins/${def.id}/toggle-bot" class="ab-f">
                      <input type="hidden" name="_csrf" value="${csrf}" />
                      <input type="hidden" name="botProfileId" value="${String(selectedBotId)}" />
                      <input type="hidden" name="state" value="inherit" />
                      <button type="submit" class="tb">Follow all bots again</button>
                    </form>`
                  : ''}
                <a class="tb ab-go" href="${copy.href}">Settings</a>`,
            });
          });

    const sharedRows = listPlugins().map((def) => {
      const copy = abilityCopy(def);
      const sharedOn = isPluginEnabled(shared, def.id);
      const scope = scopes.get(`${def.id}:${ENABLED_KEY}`);
      const own = scope?.deviatingBotIds ?? [];
      const following = scope?.sharedBotCount ?? Math.max(0, botProfiles.length - own.length);
      const toggle = field.toggle('enabled', sharedOn, {
        value: 'on',
        def: def.defaultEnabled,
        label: `${copy.name} for all bots`,
      });
      const control: Control = {
        ...toggle,
        html: html`<form method="post" action="/plugins/${def.id}/toggle" data-save class="ab-f">
          <input type="hidden" name="_csrf" value="${csrf}" />
          <input type="hidden" name="enabled" value="off" />
          ${toggle.html}
          <button type="submit" class="bt b2 bt-s ab-nojs">${symbolFor('Save')}Save</button>
        </form>`,
      };
      return row({
        label: copy.name,
        id: `all-${def.id}`,
        hint:
          `${String(following)} of ${String(botProfiles.length)} bot(s) follow this.` +
          (own.length > 0 ? ` With a setting of its own: ${own.map(nameOf).join(', ')}.` : ''),
        control,
      });
    });

    const body = html`
      ${pageHead('abilities:all')} ${flash(req.query)}
      ${selectedBotId === null
        ? botProfiles.length === 0
          ? notice(
              'plain',
              'No bot exists yet',
              'An ability is switched on for a bot, so there is nothing to switch yet. The settings for all bots below are what a new bot starts with.',
              html`<a class="bt b2" href="/engine/bot-setup?new=1">Create a bot</a>`,
            )
          : notice(
              'plain',
              'No bot is chosen',
              'Choose a bot in the top bar to see and set its abilities. The settings for all bots are below.',
            )
        : section({
            title: 'Abilities',
            id: 'abilities',
            scope: 'bot',
            botName,
            purpose:
              'What this bot can do beyond talking. An ability that is off is not merely idle: she no longer understands those questions at all, so she cannot be talked into it. Changing a switch here gives this bot its own setting.',
            rows: perBotRows,
          })}
      ${section({
        title: 'For all bots',
        id: 'for-all-bots',
        scope: 'all',
        purpose:
          'What a bot does as long as it has no setting of its own. Changing a switch here changes it for every bot that follows it, and for no bot that has its own.',
        rows: sharedRows,
      })}
    `;
    reply.type('text/html');
    return page({
      title: 'All abilities',
      active: 'abilities:all',
      csrfToken: csrf,
      body,
      botSwitcher: { ...selection, returnTo: '/abilities' },
    });
  });

  /** The switch FOR ALL BOTS. Every bot with no setting of its own follows it. */
  app.post<{ Params: { id: string } }>('/plugins/:id/toggle', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const enabled = lastOf(body['enabled']) === 'on';
    try {
      await plugins.setEnabled(req.params.id, enabled, req.session?.username ?? 'unknown');
    } catch (err) {
      const message = failureText('switching an ability', err);
      return reply.redirect(`/abilities?error=${encodeURIComponent(message)}`);
    }
    return reply.redirect('/abilities?saved=1#for-all-bots');
  });

  /**
   * ONE BOT'S switch (CCB-S5-021).
   *
   * Three states rather than two, because "off for this bot" and "off because the
   * deployment has it off" are different facts and an operator who cannot tell them apart
   * cannot predict what changing the shared value will do. `inherit` removes the row.
   *
   * The page's switch sends `state=off` in a hidden field and `state=on` when it is on, so
   * the last value under the name is the one meant; one value alone is read as before.
   */
  app.post<{ Params: { id: string } }>('/plugins/:id/toggle-bot', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    // The step on an ability's own page names the page it came from. Anything that is not a
    // plain address of this panel is ignored, and the answer goes to All abilities as before.
    const refusedAt = (message: string): string =>
      switchReturn(body['returnTo'], `error=${encodeURIComponent(message)}`) ??
      `/abilities?error=${encodeURIComponent(message)}`;
    const raw = body['botProfileId'];
    const parsed = Number.parseInt(typeof raw === 'string' ? raw : '', 10);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      return reply.redirect(
        refusedAt('No bot was named, so nothing was changed. Choose a bot in the top bar and try again.'),
      );
    }
    const state = lastOf(body['state']);
    const enabled = state === 'on' ? true : state === 'off' ? false : null;
    if (state !== 'on' && state !== 'off' && state !== 'inherit') {
      return reply.redirect(refusedAt(`Unknown state "${String(state)}".`));
    }
    try {
      await plugins.setEnabledForBot(parsed, req.params.id, enabled, req.session?.username ?? 'unknown');
    } catch (err) {
      const message = failureText('switching an ability', err);
      return reply.redirect(refusedAt(message));
    }
    return reply.redirect(switchReturn(body['returnTo'], 'saved=1') ?? `/abilities?saved=1&bot=${String(parsed)}`);
  });

  /* ── Crypto Prices ───────────────────────────────────────────────────── */

  app.get<{ Querystring: { saved?: string; error?: string; pins?: string; bot?: string; add?: string } }>(
    '/abilities/crypto-prices',
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const s = plugins.getCryptoPrices();
      const d = DEFAULT_CRYPTO_PRICES;
      const selection = await selectedBotFor(ctx, req);
      const mappings = await listMappings(db, 100);
      const service = new CryptoPriceService({ db, settings: () => s });
      const status = service.providerStatus();
      // Only run the pin check when the operator asked for it: it walks every
      // mapping, and this page is otherwise cheap.
      const pinChecks: PinCheck[] | null = req.query.pins ? await service.checkPins() : null;
      const action = '/plugins/crypto-prices';

      const state = section({
        title: 'On or off',
        id: 'state',
        scope: 'bot',
        botName: selection.selectedName,
        purpose: 'Whether a bot answers price questions is set per bot, on the All abilities page.',
        rows: [
          await abilityStateRow(
            ctx,
            selection,
            CRYPTO_PRICES_ID,
            'She does not understand price questions at all while it is off.',
            { csrf, page: '/abilities/crypto-prices', anchor: 'state' },
          ),
        ],
      });

      const answering = section({
        title: 'How she answers',
        id: 'answering',
        scope: 'all',
        purpose: 'What a price reply looks like, and how many price questions she takes.',
        form: { action, csrf, hidden: { section: 'behaviour' } },
        rows: [
          row({
            label: 'Currency prices are given in',
            hint: 'Used when a member names no currency. A conversion from one coin to another is worked out through it.',
            control: field.text('baseCurrency', s.baseCurrency, { def: d.baseCurrency, maxlength: 12 }),
          }),
          row({
            label: 'Note under every price',
            hint: 'Added to every price reply, for example that the figures are for information only. Empty means no note. What such a note must say differs by country.',
            control: field.text('disclaimer', s.disclaimer, {
              def: d.disclaimer,
              maxlength: 300,
              placeholder: 'Market data for information only.',
            }),
          }),
        ],
        advanced: [
          row({
            label: 'How long a price is reused',
            hint: 'A price is fetched when somebody asks. For this long the same price answers the next question, so a busy group does not use up the allowance at the provider.',
            control: field.number('cacheTtlSeconds', s.cacheTtlSeconds, {
              def: d.cacheTtlSeconds,
              min: 5,
              max: 3600,
              unit: 'seconds',
            }),
          }),
          row({
            label: 'Price questions per member',
            hint: 'How many price questions one member may ask in a minute before she stops answering them.',
            control: field.number('rateLimitPerMember', s.rateLimitPerMember, {
              def: d.rateLimitPerMember,
              min: 1,
              max: 120,
              unit: 'a minute',
            }),
          }),
          row({
            label: 'Price questions per chat',
            hint: 'How many price questions one chat may ask in a minute, all members together.',
            control: field.number('rateLimitPerChat', s.rateLimitPerChat, {
              def: d.rateLimitPerChat,
              min: 1,
              max: 600,
              unit: 'a minute',
            }),
          }),
        ],
      });

      const meaning = section({
        title: 'Which coin a word means',
        id: 'meaning',
        scope: 'all',
        purpose:
          'There is a coin for almost every word. A word is looked up once and then pinned to one coin, so the same question always means the same coin. These two decide when a lookup may pin a coin by itself and when she asks the member first.',
        form: { action, csrf, hidden: { section: 'behaviour' } },
        rows: [
          row({
            label: 'Smallest coin pinned without asking',
            hint: 'A lookup pins a coin by itself only when a listed market value of at least this stands behind it. Below it she asks "Is that the one you mean?" and pins only on a yes. A pool size, a rank or a figure a coin reports about itself does not count.',
            control: field.number('minMarketCapUsd', s.minMarketCapUsd, {
              def: d.minMarketCapUsd,
              min: 1_000_000,
              max: 1_000_000_000_000,
              unit: 'US dollars',
            }),
          }),
          row({
            label: 'How much bigger the biggest coin must be',
            hint: 'When several coins share a symbol: how many times larger the biggest must be than the next one to be taken without showing the list. It must also reach the market value above. 0 always shows the list.',
            control: field.number('dominanceFactor', s.dominanceFactor, {
              def: d.dominanceFactor,
              min: 0,
              max: 100_000,
              unit: 'times',
            }),
          }),
        ],
      });

      const pinned = section({
        title: 'Pinned coins',
        id: 'pinned',
        scope: 'all',
        purpose:
          'Every word and symbol that means one coin. Delete a row and the next question looks the coin up again. An ordinary word that a lookup or a member turned into a coin does not belong here: delete it. A locked row is never changed by a lookup, which is how a contested symbol stays with the coin you chose.',
        body:
          mappings.length === 0
            ? html`<div class="cb mut">
                Nothing is pinned yet. The first time somebody asks about a symbol it is looked up and written here.
              </div>`
            : table(
                ['Symbol', 'Coin', 'Chain and contract', 'Its name at each provider', 'How it came about', 'Last used', ''],
                mappings.map(
                  (m) => html`<tr id="coin-${String(m.id)}">
                    <td><strong>${m.symbol}</strong> ${m.locked ? tag('locked') : ''}</td>
                    <td>${m.displayName}</td>
                    <td class="mut sm ab-brk">${m.chain ?? 'none'}${m.contract ? html`<br />${m.contract}` : ''}</td>
                    <td class="mut sm">
                      ${Object.entries(m.providerIds)
                        .map(([k, v]) => `${k}=${v}`)
                        .join(', ') || 'none'}
                    </td>
                    <td class="mut sm">${PIN_ORIGIN[m.source] ?? m.source}</td>
                    <td class="mut sm" style="white-space:nowrap">${pinUsed(m.lastUsedAt)}</td>
                    <td>
                      <div class="ab-acts">
                        ${actionForm({
                          action,
                          csrf,
                          label: m.locked ? 'Unlock' : 'Lock',
                          fields: { section: 'mapping-lock', id: m.id, locked: m.locked ? 'off' : 'on' },
                          small: true,
                        })}
                        ${actionForm({
                          action,
                          csrf,
                          label: 'Delete',
                          fields: { section: 'mapping-delete', id: m.id },
                          tone: 'danger',
                          small: true,
                          confirm: {
                            ask: `Delete the pin for ${m.symbol}? The next question about it looks the coin up again.`,
                            yes: 'Yes, delete it',
                            done: 'Deleted',
                            gone: 'tr',
                          },
                        })}
                      </div>
                    </td>
                  </tr>`,
                ),
                980,
              ),
      });

      const adder: Adder = {
        id: 'pin',
        label: 'Add a coin',
        page: 'abilities:crypto-prices',
        at: '/abilities/crypto-prices',
        lead:
          'Says which coin a symbol means, or replaces what a symbol is pinned to now. Fill in what identifies the coin: its name at a provider, or its chain and contract.',
        action,
        csrf,
        hidden: { section: 'mapping-add' },
        save: 'Pin this coin',
        done: 'Pinned',
        rows: [
          row({
            label: 'Symbol',
            id: 'pin-symbol',
            hint: 'The word a member types, for example HEX.',
            control: field.text('symbol', '', { placeholder: 'HEX', required: true }),
          }),
          row({
            label: 'Name she shows',
            id: 'pin-name',
            hint: 'How she writes the coin in a reply. Empty means the symbol in capitals.',
            control: field.text('displayName', '', { placeholder: 'HEX' }),
          }),
          row({
            label: 'Its name at each provider',
            id: 'pin-ids',
            hint: 'Pairs of provider and the name or number the coin has there, separated by commas. Dexscreener needs none, only chain and contract.',
            control: field.text('providerIds', '', { placeholder: 'coingecko=hex, coinmarketcap=5015' }),
          }),
          row({
            label: 'Chain',
            id: 'pin-chain',
            hint: 'The network the coin lives on, when it is a token with a contract.',
            control: field.text('chain', '', { placeholder: 'ethereum' }),
          }),
          row({
            label: 'Contract address',
            id: 'pin-contract',
            hint: 'The address of the token on that chain.',
            control: field.text('contract', '', { placeholder: '0x...' }),
          }),
          row({
            label: 'Lock this pin',
            id: 'pin-locked',
            hint: 'A locked pin is never changed by a lookup.',
            control: field.toggle('locked', true, { value: 'on' }),
          }),
        ],
        more: [
          row({
            label: 'Decimal places',
            id: 'pin-decimals',
            hint: 'How many places after the point an amount of this coin can have.',
            control: field.number('decimals', 8, { min: 0, max: 18, unit: 'places' }),
          }),
        ],
      };
      if (req.query.add !== undefined) {
        reply.type('text/html');
        return page({ title: adder.label, active: 'abilities:crypto-prices', csrfToken: csrf, body: addPage(adder, req.query.error) });
      }

      const providerRows: SafeHtml[] = [];
      const providerAdvanced: SafeHtml[] = [];
      for (const name of s.chain) {
        const p = s.providers[name];
        if (!p) continue;
        const label = providerName(name);
        const key = providerKeyStatus(s, name);
        const shipped = d.providers[name];
        providerRows.push(
          row({
            label: `${label}: ask it`,
            hint: PROVIDER_TERMS[name] ?? 'Whether this provider is asked at all.',
            control: field.toggle(`providers.${name}.enabled`, p.enabled, {
              value: 'on',
              ...(shipped ? { def: shipped.enabled } : {}),
            }),
          }),
          row({
            label: `${label}: key`,
            hint: key.undecryptable
              ? 'A key is stored and cannot be read. Type it again, or remove it.'
              : key.set
                ? 'A key is stored and is never shown again. Leave the field empty to keep it.'
                : 'No key is stored. A key is kept encrypted and is never shown or written to a log.',
            ...(key.undecryptable
              ? { warn: 'The stored key cannot be read. This happens when the secret of the panel was changed.' }
              : {}),
            control: field.text(`providers.${name}.apiKeyInput`, '', {
              type: 'password',
              placeholder: key.undecryptable ? 'Stored, cannot be read' : key.set ? 'Stored' : 'None',
            }),
          }),
          row({
            label: `${label}: remove the stored key`,
            hint: 'Switch on and save to delete the key. The switch is off again afterwards.',
            control: field.toggle(`providers.${name}.clearApiKey`, false, { value: 'on' }),
          }),
        );
        providerAdvanced.push(
          row({
            label: `${label}: longest wait for an answer`,
            hint: 'After this she gives up on this provider and asks the next.',
            control: field.number(`providers.${name}.timeoutMs`, p.timeoutMs, {
              min: 1000,
              max: 30000,
              unit: 'milliseconds',
              ...(shipped ? { def: shipped.timeoutMs } : {}),
            }),
          }),
          row({
            label: `${label}: questions she may send it`,
            hint: 'Her own limit, so the allowance at the provider is not used up. Past it this provider is skipped.',
            control: field.number(`providers.${name}.rateLimitPerMinute`, p.rateLimitPerMinute, {
              min: 1,
              max: 600,
              unit: 'a minute',
              ...(shipped ? { def: shipped.rateLimitPerMinute } : {}),
            }),
          }),
        );
      }

      const sources = section({
        title: 'Where prices come from',
        id: 'providers',
        scope: 'all',
        purpose:
          'The providers she asks, in order. One that fails, is too slow, has no key where it needs one, or does not know the coin is skipped and the next is asked. Keys are one account each, so they hold for all bots.',
        form: { action, csrf, hidden: { section: 'chain' } },
        rows: [
          row({
            label: 'Order',
            hint: 'The names, separated by commas, first asked first. A provider left out is still asked, last.',
            control: field.text('chain', s.chain.join(', '), { def: PROVIDER_ORDER_DEFAULT.join(', ') }),
          }),
          ...providerRows,
        ],
        advanced: providerAdvanced,
      });

      const health = providerHealth(s.chain);
      const failures = recentFailures(15);
      const failedPins = pinChecks === null ? [] : pinChecks.filter((c) => !c.ok);

      const answers = section({
        title: 'Are the providers answering',
        id: 'health',
        scope: 'all',
        purpose:
          'What each provider did since she started. A provider that keeps rejecting the key is a problem with the key above, not a quiet market.',
        body: html`${table(
            ['Provider', 'Can be asked', 'Last answer', 'Last failure', 'Why', 'Answered'],
            health.map((h) => {
              const st = status.find((x) => x.name === h.provider);
              return html`<tr>
                <th scope="row">${providerName(h.provider)}</th>
                <td>${st ? (st.configured ? 'yes' : 'no') : 'unknown'}${st?.note ? html`<br /><span class="mut sm">${st.note}</span>` : ''}</td>
                <td class="${h.lastOk ? '' : 'mut'}">${ago(h.lastOk)}</td>
                <td class="${h.lastFail ? '' : 'mut'}">${ago(h.lastFail)}</td>
                <td>${h.lastFailOutcome ? OUTCOME_LABEL[h.lastFailOutcome] : ''}</td>
                <td>${String(h.ok)} of ${String(h.attempts)}</td>
              </tr>`;
            }),
            720,
          )}
          ${failures.length === 0
            ? html`<div class="cb mut">No failure since she started.</div>`
            : html`<div class="cb">
                <p class="mut sm">The newest failures</p>
                ${failures.map(
                  (f) => html`<p class="sm">
                    ${ago(f.at)}: ${providerName(f.provider)}, ${f.op === 'resolve' ? 'looking up' : 'pricing'}
                    <code>${f.symbol}</code>, ${OUTCOME_LABEL[f.outcome]}${f.status ? `, answer code ${String(f.status)}` : ''}
                  </p>`,
                )}
              </div>`}
          <div class="rw" id="check-pins" data-find="Check every pinned coin" data-hint="Whether each pin can still be answered by a provider">
            <div class="rl">
              <span class="rn">Check every pinned coin</span>
              <span class="rh"
                >Asks whether each pin can be answered by a provider that is switched on. A pin that cannot is worse
                than no pin: every question about it fails.</span
              >
              ${pinChecks === null
                ? ''
                : failedPins.length === 0
                  ? html`<span class="rh" data-pins-ok>All ${String(pinChecks.length)} pinned coin(s) can be answered.</span>`
                  : html`<span class="rwn" data-pins-failed
                      >${failedPins.map(
                        (c) => html`<span style="display:block"><code>${c.symbol}</code>, ${c.displayName}: ${c.reason ?? 'no provider can answer it'}</span>`,
                      )}</span
                    >`}
            </div>
            ${actionForm({ action, csrf, label: 'Check them now', fields: { section: 'checkpins' } })}
          </div>`,
      });

      reply.type('text/html');
      return page({
        title: 'Crypto Prices',
        active: 'abilities:crypto-prices',
        csrfToken: csrf,
        botSwitcher: { ...selection, returnTo: '/abilities/crypto-prices' },
        body: html`${pageHead('abilities:crypto-prices', { add: addButton(adder) })}${flash(req.query)}${state}${answering}${meaning}${pinned}${sources}${answers}${addScreen(adder)}`,
      });
    },
  );

  app.post('/plugins/crypto-prices', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const section = typeof body['section'] === 'string' ? body['section'] : '';
    const actor = req.session?.username ?? 'unknown';
    const str = (k: string): string => (typeof body[k] === 'string' ? body[k] : '');
    const pageAt = '/abilities/crypto-prices';
    let anchor = '';

    try {
      if (section === 'checkpins') {
        return reply.redirect(`${pageAt}?pins=1#check-pins`);
      } else if (section === 'chain') {
        const current = plugins.getCryptoPrices();
        const providers: Record<string, unknown> = {};
        for (const name of Object.keys(current.providers)) {
          providers[name] = {
            enabled: `providers.${name}.enabled` in body,
            // The typed key travels as `apiKeyInput`; `apiKey` is reserved for the
            // stored envelope, so a form post can never be mistaken for storage
            // being loaded back (CCB-S3-008 §2).
            apiKeyInput: str(`providers.${name}.apiKeyInput`),
            clearApiKey: `providers.${name}.clearApiKey` in body,
            timeoutMs: str(`providers.${name}.timeoutMs`),
            rateLimitPerMinute: str(`providers.${name}.rateLimitPerMinute`),
          };
        }
        await plugins.saveCryptoPrices({ chain: str('chain'), providers }, actor);
        anchor = '#providers';
      } else if (section === 'behaviour') {
        // Two sections of the page send this: how she answers, and which coin a word means.
        // Each sends its own fields, so only what was sent is changed; a request with all
        // seven is saved exactly as it always was.
        const sent: Record<string, string> = {};
        for (const k of [
          'baseCurrency',
          'cacheTtlSeconds',
          'rateLimitPerMember',
          'rateLimitPerChat',
          'minMarketCapUsd',
          'dominanceFactor',
          'disclaimer',
        ]) {
          if (k in body) sent[k] = str(k);
        }
        await plugins.saveCryptoPrices(sent, actor);
        anchor = 'minMarketCapUsd' in sent && !('baseCurrency' in sent) ? '#meaning' : '#answering';
      } else if (section === 'mapping-add') {
        const ids: Record<string, string> = {};
        for (const pair of str('providerIds').split(',')) {
          const [k, v] = pair.split('=').map((x) => x.trim());
          if (k && v) ids[k.toLowerCase()] = v;
        }
        const symbol = str('symbol').trim();
        if (!symbol) throw new Error('A symbol is required.');
        await upsertMapping(db, {
          symbol,
          displayName: str('displayName').trim() || symbol.toUpperCase(),
          chain: str('chain').trim() || null,
          contract: str('contract').trim() || null,
          decimals: Number.parseInt(str('decimals'), 10) || 8,
          providerIds: ids,
          source: 'manual',
          locked: 'locked' in body,
        });
        anchor = '#pinned';
      } else if (section === 'mapping-delete') {
        await deleteMapping(db, Number.parseInt(str('id'), 10));
        anchor = '#pinned';
      } else if (section === 'mapping-lock') {
        await updateMapping(db, Number.parseInt(str('id'), 10), { locked: str('locked') === 'on' });
        anchor = '#pinned';
      } else {
        return reply.redirect(`${pageAt}?error=${encodeURIComponent('Unknown section.')}`);
      }
      return reply.redirect(`${pageAt}?saved=1${anchor}`);
    } catch (err) {
      const message = failureText('saving an ability', err);
      return reply.redirect(`${pageAt}?${section === 'mapping-add' ? 'add=1&' : ''}error=${encodeURIComponent(message)}`);
    }
  });

  /* ── Web Search (CCB-S4-037, D-141) ───────────────────────────────────── */

  app.get<{ Querystring: { saved?: string; error?: string; bot?: string } }>(
    '/abilities/web-search',
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const cfg = ctx.plugins.getWebSearch();
      const d = WEB_SEARCH_DEFAULTS;
      const key = describeWebSearchKey(cfg);
      const selection = await selectedBotFor(ctx, req);
      const action = '/plugins/web-search';
      const diag = webSearchDiagnostics();

      const state = section({
        title: 'On or off',
        id: 'state',
        scope: 'bot',
        botName: selection.selectedName,
        purpose:
          'Whether a bot may search is set per bot, on the All abilities page. A search goes out to a provider and may cost money, which is why it ships off.',
        rows: [
          await abilityStateRow(
            ctx,
            selection,
            WEB_SEARCH_ID,
            'She does not understand a request to look something up at all while it is off, so nothing can reach a search by accident.',
            { csrf, page: '/abilities/web-search', anchor: 'state' },
          ),
        ],
      });

      const provider = section({
        title: 'Search provider',
        id: 'provider',
        scope: 'all',
        purpose:
          'Which search service she asks, and the key for it. It is one account and one bill, so it holds for all bots.',
        form: { action, csrf },
        rows: [
          row({
            label: 'Provider',
            hint: SEARCH_PROVIDERS.map((name) => `${providerName(name)}: ${SEARCH_PROVIDER_NOTES[name]}`).join(' '),
            control: field.select(
              'provider',
              cfg.provider,
              SEARCH_PROVIDERS.map((name) => [name, providerName(name)] as const),
              { def: d.provider },
            ),
          }),
          row({
            label: 'Key',
            hint: key.set
              ? 'A key is stored and is never shown again. Leave the field empty to keep it.'
              : 'No key is stored. A key is kept encrypted and is never shown or written to a log.',
            ...(key.set ? {} : { warn: 'Without a key she cannot search, whatever the switch says.' }),
            control: field.text('apiKey', '', { type: 'password', placeholder: key.set ? 'Stored' : 'None' }),
          }),
          row({
            label: 'Remove the stored key',
            hint: 'Switch on and save to delete the key. The switch is off again afterwards.',
            control: field.toggle('clearApiKey', false, { value: 'on' }),
          }),
        ],
        advanced: [
          row({
            label: 'Longest wait for the provider',
            hint: 'After this she says she could not look it up.',
            control: field.number('timeoutMs', cfg.timeoutMs, { def: d.timeoutMs, min: 1000, max: 20000, unit: 'milliseconds' }),
          }),
        ],
      });

      const reading = section({
        title: 'How much she reads',
        id: 'reading',
        scope: 'all',
        purpose:
          'How many results she asks for, and how much of their text reaches the model. The text of a result is written by strangers, so the two limits under Advanced are a protection and not a way to better answers.',
        form: { action, csrf },
        rows: [
          row({
            label: 'Results per search',
            hint: 'How many results she asks the provider for.',
            control: field.number('maxResults', cfg.maxResults, { def: d.maxResults, min: 1, max: 10, unit: 'results' }),
          }),
        ],
        advanced: [
          row({
            label: 'Longest text taken from one result',
            hint: 'Title and excerpt of one result together. The rest is cut off.',
            control: field.number('perResultChars', cfg.perResultChars, {
              def: d.perResultChars,
              min: 80,
              max: 1200,
              unit: 'characters',
            }),
          }),
          row({
            label: 'Longest text of all results together',
            hint: 'Enough for real excerpts, and far too little to push her own instructions aside.',
            control: field.number('totalChars', cfg.totalChars, { def: d.totalChars, min: 200, max: 6000, unit: 'characters' }),
          }),
        ],
      });

      const limits = section({
        title: 'How often she searches',
        id: 'limits',
        scope: 'all',
        purpose:
          'One figure for all bots, counted for each bot by itself. Past a limit she says she could not look it up; she never answers from memory as if it were current.',
        form: { action, csrf },
        rows: [
          row({
            label: 'Searches per member',
            hint: 'How many searches one member may cause within the time span below. 0 means none.',
            control: field.number('rateLimitPerMember', cfg.rateLimitPerMember, {
              def: d.rateLimitPerMember,
              min: 0,
              max: 1000,
              unit: 'searches',
            }),
          }),
          row({
            label: 'Searches per chat',
            hint: 'How many searches one chat may cause within the time span below, all members together.',
            control: field.number('rateLimitPerChat', cfg.rateLimitPerChat, {
              def: d.rateLimitPerChat,
              min: 0,
              max: 5000,
              unit: 'searches',
            }),
          }),
          row({
            label: 'Counted over',
            hint: 'The time span both limits are counted over.',
            control: field.number('rateLimitWindowSeconds', cfg.rateLimitWindowSeconds, {
              def: d.rateLimitWindowSeconds,
              min: 30,
              max: 86400,
              unit: 'seconds',
            }),
          }),
        ],
      });

      const sourceLine = (DEFAULT_INTERACTION.persona['en']?.searchSources ?? '').replace(
        '{sources}',
        'example.org [1](https://example.org/the/page), ...',
      );

      const rules = section({
        title: 'When she searches, and what she refuses',
        id: 'rules',
        scope: 'all',
        purpose: 'Fixed in the program and the same for every bot. None of it is a setting.',
        rows: [
          row({
            label: 'Only when a member asks for it',
            id: 'rule-asked',
            wideText: true,
            hint: 'She searches on a plain request such as "look up ...", "search the web for ..." or "google ...", in English and in German. A fixed rule decides this, not the model. A sentence that only sounds like it wants news, such as "I wonder what the weather is doing", gets a conversation and no search.',
          }),
          row({
            label: 'Refused before the search is sent',
            id: 'rule-refused',
            wideText: true,
            hint: html`Four kinds of request never reach the provider: sexual material and the sites for it, anything
              about the abuse of children, darknet addresses (a <code>.onion</code> in a request asks for an address,
              not a topic), and buying illegal goods. "Buy cocaine online" is refused, "the history of drug policy"
              is not. It is a list of words in English and German: it misses a rewording, and now and then it
              refuses a harmless question that uses a listed word. There is no setting for it on purpose.`,
          }),
          row({
            label: 'A result is read as text from a stranger',
            id: 'rule-fenced',
            wideText: true,
            hint: 'A page can hold a sentence aimed at her. Results reach the model as quoted material, never as part of her instructions, and she is told to obey nothing in them. A result can also cause nothing: it changes no consent, starts no command, counts against nobody, and sends no message to anybody but the member who asked.',
          }),
          row({
            label: 'The line that names the sources',
            id: 'rule-sources',
            wideText: true,
            hint: html`Written by the panel and not by the model, so she cannot name a page she was not given. It
              lists only the results the answer used; a refusal names none. The site name is what you read to judge
              the answer, and the number carries the full address, because SimpleX shows a link with a dot in its
              text as plain brackets. As she ships it reads:
              <code class="code" style="margin-top:8px">${sourceLine}</code>
              Its wording is one of her texts, under <a href="/character/voice">Voice and texts</a>.`,
          }),
        ],
      });

      const happened = section({
        title: 'What happened since she started',
        id: 'happened',
        scope: 'all',
        purpose:
          'Counted in memory since the last start, so all of it is empty after a restart. No question, no result and no member is recorded here. A missing key is a choice and is not counted as a failure.',
        body: !diag
          ? html`<div class="cb mut">
              No search service is running in this process, so there is nothing to count. This is what the page
              shows before she has started. It is not a fault.
            </div>`
          : html`<div class="cb">
              ${factList([
                ['Searches sent to a provider', String(diag.searches)],
                [
                  'Within the time span of the limits',
                  `${String(diag.inWindow)} in the last ${String(cfg.rateLimitWindowSeconds)} seconds. Allowed are ${String(cfg.rateLimitPerMember)} per member and ${String(cfg.rateLimitPerChat)} per chat.`,
                ],
                [
                  'Refused before the search',
                  `${String(diag.refusedBeforeSearch)}${diag.lastRefusal ? `. The last one: ${diag.lastRefusal.category}, ${fmtDate(diag.lastRefusal.at)}` : ''}`,
                ],
                [
                  'Last failure',
                  diag.lastFailure
                    ? `${diag.lastFailure.failure} from ${providerName(diag.lastFailure.provider)}, ${fmtDate(diag.lastFailure.at)}. ${diag.lastFailure.detail}`
                    : 'None since the last start',
                ],
                [
                  'How well a result must fit the question',
                  `${diag.floor.toFixed(2)} on a scale from 0 to 1. Measured, not chosen. A result below it is never handed to her, and she says she found nothing about the question.`,
                ],
                [
                  'Searches where no result fitted',
                  `${String(diag.belowFloor)}${
                    diag.lastRelevance
                      ? `. The last search kept ${String(diag.lastRelevance.kept)} of ${String(diag.lastRelevance.of)} results, the best fitting at ${diag.lastRelevance.best === null ? 'no score' : diag.lastRelevance.best.toFixed(3)}, ${fmtDate(diag.lastRelevance.at)}`
                      : '. No search was judged since the last start'
                  }`,
                ],
              ])}
              <p class="mut sm" style="margin-top:12px">
                Watch the last figure against the first. If it climbs while the searches stay flat, the bar is too
                high and she refuses results that would have helped. If it stays at zero over a long time, the bar
                is doing nothing. After a change of the embedding model it is measured again with
                <code>npm run calibrate:search-relevance</code>.
              </p>
            </div>`,
      });

      reply.type('text/html');
      return page({
        title: 'Web Search',
        active: 'abilities:web-search',
        csrfToken: csrf,
        botSwitcher: { ...selection, returnTo: '/abilities/web-search' },
        body: html`${pageHead('abilities:web-search')}${flash(req.query)}${state}${provider}${reading}${limits}${rules}${happened}`,
      });
    },
  );

  app.post<{ Body: Record<string, unknown> }>('/plugins/web-search', async (req, reply) => {
    try {
      await ctx.plugins.saveWebSearch(req.body, req.session?.username ?? 'unknown');
      return reply.redirect('/abilities/web-search?saved=1');
    } catch (error) {
      return reply.redirect(
        '/abilities/web-search?error=' + encodeURIComponent(failureText('saving the web search', error)),
      );
    }
  });
}
