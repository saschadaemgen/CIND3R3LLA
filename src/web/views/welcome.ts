/**
 * Conversation, Welcome (CCB-S5-041, D-206; the page of the new structure, CCB-S6-035).
 *
 * The words, where they go, and a record of every greeting that did or did not happen.
 *
 * ── WHY THE RECORD IS HALF THE PAGE ─────────────────────────────────────────
 *
 * A greeting is invisible to the operator by construction: it goes to somebody else, once,
 * possibly in private, possibly not at all. Every other control in this panel can be tested
 * by pressing it; this one cannot. So the record of what happened is not a debugging extra,
 * it is the only way the operator ever learns whether the feature works, and a greeting that
 * was not sent with no reason beside it would leave him looking at a control that appears to
 * do nothing.
 *
 * ── ONE BOT, AND THE PAGE SAYS WHICH (D-211) ────────────────────────────────
 *
 * Everything here belongs to one bot. The page once named none, and the operator set one
 * bot's greeting believing it was shared. Every section therefore carries the bot's name.
 *
 * Whether greeting is on at all is the bot's "Welcome" ability and is switched under All
 * abilities, with every other ability. This page shows that state and links there, so the
 * switch stands in one place.
 */

import type { FastifyInstance } from 'fastify';
import type { ViewContext } from '../server.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import { field, flash, fmtDate, pageHead, row, section, table, tag, textLink, type Control } from './ui.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { resolveSelectedBot } from '../selected-bot.js';
import { switchOnStep, switchReturnTo } from './plugins.js';
import { listPluginOverridesForBot, setPluginOverride } from '../../db/plugin-overrides.js';
import { WELCOME_ID } from '../../plugins/welcome/plugin.js';
import { resolveWelcomeSettings } from '../../plugins/welcome/settings.js';
import { listGreetings } from '../../plugins/welcome/store.js';
import type { Destination, Fallback, SuppressionReason } from '../../plugins/welcome/greeting.js';
import { writeAudit } from '../../db/audit.js';
import { failureText } from '../failure.js';

const PATH = '/conversation/welcome';

function bodyStr(body: unknown, key: string): string {
  const v = (body as Record<string, unknown> | null)?.[key];
  return typeof v === 'string' ? v.trim() : '';
}

/** Why a greeting was not sent. One line each, in the operator's words. */
const WHY_NOT_SENT: Record<SuppressionReason, string> = {
  disabled: 'Welcome is switched off for this bot.',
  'no-text': 'No greeting is written for this case.',
  'already-greeted': 'This person had been greeted before, so nothing was sent again.',
  'predates-bot': 'They were already in the group when this bot arrived.',
  'no-contact': 'There is no direct connection to this member, so there is no private way to reach them.',
  prohibited: "The group does not allow direct messages from this bot's role.",
  'send-failed': 'Sending it went wrong. This one is a fault.',
};

const DESTINATIONS: { value: Destination; label: string; note: string }[] = [
  {
    value: 'group',
    label: 'In the group, for everybody to read',
    note: 'Always works. Twenty people joining in a day is twenty greetings everybody reads.',
  },
  {
    value: 'support',
    label: 'In the private support thread of the member',
    note: 'Private, and needs no permission for direct messages because it never leaves the group.',
  },
  {
    value: 'direct',
    label: 'As a direct message',
    note: "Needs a direct connection to the member, which the group's rules may not allow.",
  },
];

const FALLBACKS: { value: Fallback; label: string }[] = [
  { value: 'group', label: 'Greet in the group instead' },
  { value: 'none', label: 'Do not greet at all' },
];

const ROUTE_LABEL: Record<string, string> = {
  group: 'Sent in the group',
  support: 'Sent in the private support thread',
  direct: 'Sent as a direct message',
};

/** One choice out of a few, as radio buttons, so it works with no script. */
function choice(
  name: string,
  current: string,
  options: readonly { value: string; label: string; note?: string }[],
  label: string,
): Control {
  return {
    name,
    wide: true,
    changed: false,
    html: html`<div class="cv-opts" role="radiogroup" aria-label="${label}">
      ${options.map(
        (o) =>
          html`<label class="cv-opt"
            ><input type="radio" name="${name}" value="${o.value}" data-ctl="${name}" ${o.value === current
              ? raw('checked')
              : ''} /><span
              ><span class="cv-opt-l">${o.label}</span>${o.note
                ? html`<span class="cv-opt-n">${o.note}</span>`
                : ''}</span
            ></label
          >`,
      )}
    </div>`,
  };
}

export function registerWelcomePage(app: FastifyInstance, ctx: ViewContext): void {
  const { db } = ctx;

  app.get<{ Querystring: { bot?: string; saved?: string; error?: string; ok?: string } }>(PATH, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const profiles = await listBotOnboardingProfiles(db);
    // The bot chosen at the top, not the first one (D-211): this once read the first bot
    // whatever was chosen, so every save went to the same bot.
    const selection = resolveSelectedBot(profiles, req.query.bot, req.session?.selectedBotProfileId ?? null);
    const selected = selection.selectedId;
    const botName = selected === null ? null : (profiles.find((p) => p.id === selected)?.displayName ?? null);

    let body: SafeHtml;
    if (selected === null) {
      body = section({
        title: 'The greeting',
        id: 'greeting',
        scope: 'Each bot has its own',
        purpose: 'Every bot has its own greeting, its own place to send it and its own record.',
        rows: [
          row({
            label: 'What she says',
            blocked:
              profiles.length === 0
                ? html`There is no bot yet. <a href="/engine/bot-setup?new=1">Create one</a> first.`
                : 'Choose a bot at the top to write its greeting.',
          }),
        ],
      });
    } else {
      // Read from this bot's own rows, as the greeting itself is.
      const overrides = await listPluginOverridesForBot(db, selected);
      const val = (key: string): unknown => overrides.find((o) => o.pluginId === WELCOME_ID && o.key === key)?.value;
      const str = (key: string): string => (typeof val(key) === 'string' ? String(val(key)) : '');
      const resolved = await resolveWelcomeSettings(db, ctx.plugins.getStates(), selected);
      const greetings = await listGreetings(db, selected, 50);
      const who = botName ?? 'this bot';
      const abilities = `/abilities?bot=${String(selected)}#ability-${WELCOME_ID}`;

      const state = section({
        title: 'Whether she greets',
        id: 'state',
        scope: 'bot',
        botName,
        purpose: 'A member is greeted once, when they join a group this bot is in.',
        rows: [
          row({
            label: `Welcome for ${who}`,
            id: 's-welcome-state',
            hint: 'Switched on and off with the other abilities.',
            // While it is off the row carries the step that switches it on, so a greeting
            // written here can be made to work here. The switch itself stays on All abilities.
            control: html`${tag(resolved.enabled ? 'On' : 'Off', resolved.enabled ? 'on' : 'off')}
            ${resolved.enabled
              ? ''
              : switchOnStep({
                  pluginId: WELCOME_ID,
                  botId: selected,
                  botName: who,
                  csrf,
                  returnTo: switchReturnTo(selection, PATH, 'state'),
                })}
            ${textLink(abilities, resolved.enabled ? 'Change under All abilities' : 'All abilities')}`,
            free: true,
            ...(resolved.enabled && resolved.text === ''
              ? { warn: 'It is on and no greeting is written, so nobody is greeted. Write one below.' }
              : !resolved.enabled && resolved.text !== ''
                ? {
                    warn: `A greeting is written and Welcome is off for ${who}, so nobody is greeted until it is switched on.`,
                  }
                : {}),
          }),
        ],
      });

      const greeting = section({
        title: 'The greeting',
        id: 'greeting',
        scope: 'bot',
        botName,
        purpose: `What ${who} says to somebody who has just joined, and where. Your other bots each have their own.`,
        form: { action: '/welcome/save', csrf, hidden: { botProfileId: selected } },
        rows: [
          row({
            label: 'What she says',
            hint: html`<code>{{member}}</code> stands for their name and <code>{{group}}</code> for the
              group. The model does not write this and never sees it: the words go out exactly as
              you wrote them. Empty means nobody is greeted.`,
            control: field.area('text', str('text'), { rows: 4 }),
          }),
          row({
            label: 'Where it goes',
            id: 's-destination',
            hint: 'One greeting goes to one place.',
            control: choice('destination', resolved.destination, DESTINATIONS, 'Where it goes'),
          }),
          row({
            label: 'If the private way is not open',
            id: 's-fallback',
            hint: 'For the two private places above, when there is no connection to the member or the group does not allow one. A send that fails is never turned into a group greeting: that would hide a fault.',
            control: choice('fallback', resolved.fallback, FALLBACKS, 'If the private way is not open'),
          }),
        ],
        advanced: [
          row({
            label: 'Different words for somebody coming back',
            hint: 'Off, one greeting is for everybody. On, a member whose messages are already in the archive and who was never greeted gets the second text.',
            control: field.toggle('separateReturning', val('separateReturning') === true, { value: 'yes', def: false }),
          }),
          row({
            label: 'What she says to somebody coming back',
            hint: 'Only used when the switch above is on. The same two placeholders work.',
            control: field.area('returningText', str('returningText'), { rows: 3 }),
          }),
        ],
      });

      const happened = section({
        title: 'What happened',
        id: 'what-happened',
        scope: 'bot',
        botName,
        purpose:
          'Every time somebody joined: whether they were greeted, where, and if not, why not. The newest 50.',
        body:
          greetings.length === 0
            ? html`<div class="cb mut">
                ${resolved.enabled && resolved.text.trim() !== ''
                  ? `Nobody has joined a group ${who} is in since it began to greet.`
                  : `Nothing yet. A join is written down only while Welcome is switched on for ${who} and a greeting is written.`}
              </div>`
            : table(
                ['When', 'Who', 'Group', 'What happened', 'Why not'],
                greetings.map(
                  (g) => html`<tr>
                    <td style="white-space:nowrap">${fmtDate(g.greetedAt.toISOString())}</td>
                    <td>${g.memberName} ${g.isReturning ? tag('Coming back') : ''}</td>
                    <td>${g.groupName}</td>
                    <td>
                      ${g.route === 'suppressed'
                        ? tag('Not sent', g.reason === 'send-failed' ? 'warn' : 'off')
                        : tag(ROUTE_LABEL[g.route] ?? g.route, 'on')}
                    </td>
                    <td>${g.reason === null ? '' : (WHY_NOT_SENT[g.reason] ?? g.reason)}</td>
                  </tr>`,
                ),
                680,
              ),
      });

      body = html`${state}${greeting}${happened}`;
    }

    reply.type('text/html');
    return page({
      title: 'Welcome',
      active: 'conversation:welcome',
      csrfToken: csrf,
      // A page for one bot must carry the bot choice (D-211): without it the panel says the
      // page holds for all bots, which here is false.
      botSwitcher: { ...selection, returnTo: PATH },
      body: html`${pageHead('conversation:welcome')}${flash(req.query)}${body}`,
    });
  });

  app.post<{ Body: Record<string, unknown> }>('/welcome/save', async (req, reply) => {
    const botProfileId = Number.parseInt(bodyStr(req.body, 'botProfileId'), 10);
    if (!Number.isFinite(botProfileId)) {
      return reply.redirect(`${PATH}?error=${encodeURIComponent('Choose a bot first.')}`);
    }
    const destination = bodyStr(req.body, 'destination');
    const fallback = bodyStr(req.body, 'fallback');
    const set = async (key: string, value: unknown): Promise<void> => {
      await setPluginOverride(db, botProfileId, WELCOME_ID, key, value);
    };
    try {
      await set('text', bodyStr(req.body, 'text'));
      await set('returningText', bodyStr(req.body, 'returningText'));
      await set('separateReturning', bodyStr(req.body, 'separateReturning') === 'yes');
      // Validated against the vocabulary rather than stored as typed: an unknown destination
      // would be a setting the runner cannot act on, which is how `trigger` came to be
      // normalised, persisted, audited and read by nobody (see verify:knowledge section 6b).
      await set(
        'destination',
        (['group', 'support', 'direct'] as Destination[]).includes(destination as Destination)
          ? destination
          : 'group',
      );
      await set(
        'fallback',
        (['group', 'none'] as Fallback[]).includes(fallback as Fallback) ? fallback : 'group',
      );
      await writeAudit(
        db,
        req.session?.username ?? 'unknown',
        'welcome.settings.save',
        `bot:${String(botProfileId)}`,
        { destination, fallback },
      );
      return reply.redirect(`${PATH}?bot=${String(botProfileId)}&saved=1#greeting`);
    } catch (err) {
      const message = failureText('saving the greeting', err);
      return reply.redirect(`${PATH}?bot=${String(botProfileId)}&error=${encodeURIComponent(message)}#greeting`);
    }
  });
}
