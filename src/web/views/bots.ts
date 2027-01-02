/**
 * System, Bots (CCB-S6-035): every bot of this deployment, and which one is being edited.
 *
 * ── WHAT THIS PAGE IS FOR ────────────────────────────────────────────────────
 *
 * The top bar names ONE bot, the one whose settings the other pages show. This page is the
 * whole list behind that name: per bot its picture, what it answers to, whether the service
 * runs it and which rooms it is in, with the button that makes it the one being edited.
 *
 * It holds no setting of its own. "Edit this bot" posts to the same address with the same
 * fields as the top bar's own list (`POST /console/select-bot`), so there is one way a
 * session's choice is written and this is a second door to it, not a second mechanism.
 *
 * ── AND WHAT IT MUST NOT CLAIM ───────────────────────────────────────────────
 *
 * Rooms are what the RUNNING service last reported (`status.groups`), named per bot. A bot
 * the service is not running has no such report, and the page says that instead of "in no
 * room", which would be a statement about SimpleX that nothing here can make.
 */

import type { FastifyInstance } from 'fastify';
import { botAdder } from './ai-onboarding.js';
import { hostedIdentity, runtimeAdminAvailable, type HostedIdentity } from '../../bot/runtime/admin-actions.js';
import { listSettingOverridesForBot } from '../../db/interaction-overrides.js';
import { botIdentity, type BotIdentityFacts } from '../../profiles/bot-identity.js';
import { listBotOnboardingProfiles, type BotOnboardingProfile } from '../../profiles/bot-onboarding.js';
import { addButton, addScreen } from '../panel/add.js';
import { html, page, type SafeHtml } from '../html.js';
import { resolveSelectedBot } from '../selected-bot.js';
import type { ViewContext } from '../server.js';
import { status } from '../status.js';
import { atWork, pageHead, row, section, tag, textLink, truncate } from './ui.js';

const HERE = '/system/bots';

/**
 * Why NO bot runs, when SimpleX is not up in this service: still starting, failed, or simply
 * not running. One definition, used here and by Bot setup, because two pages that describe
 * one state in two wordings read as two states.
 */
export function serviceDown(): { tag: SafeHtml; line: string } {
  if (status.botState === 'failed') {
    return {
      tag: tag('not running', 'warn'),
      line: `SimpleX did not start in this service${status.botError ? `: ${truncate(status.botError, 160)}` : '.'}`,
    };
  }
  if (status.botState === 'starting') return { tag: atWork('starting'), line: 'The service is still starting.' };
  return { tag: tag('not running', 'off'), line: 'SimpleX is not running in this service right now.' };
}

/** Whether the service runs this bot, in one small label. Amber only for a fault. */
function stateTag(profile: BotOnboardingProfile, hosted: HostedIdentity | null): SafeHtml {
  if (!profile.enabled) return tag('paused', 'off');
  if (hosted !== null) return hosted.state === 'ready' ? tag('running', 'on') : atWork('starting');
  if (runtimeAdminAvailable()) return tag('starts at the next restart');
  return serviceDown().tag;
}

function stateLine(profile: BotOnboardingProfile, hosted: HostedIdentity | null): string {
  if (!profile.enabled) return 'Paused: the service does not start it.';
  if (hosted !== null) {
    return hosted.displayName === profile.displayName
      ? 'The service runs it.'
      : `The service runs it as ${hosted.displayName}; the name stored here is put on at the next start.`;
  }
  if (runtimeAdminAvailable()) return 'The service is running without it. It is picked up at the next restart.';
  return serviceDown().line;
}

/** The rooms the running service reported for this bot, or why there is no such report. */
function roomsLine(profile: BotOnboardingProfile, hosted: HostedIdentity | null): string {
  if (hosted === null) return 'Rooms are known only while the service runs the bot.';
  const groups = status.groups.find((g) => g.bot === hosted.displayName || g.bot === profile.displayName);
  if (groups === undefined) return 'The service has not reported its rooms yet.';
  const ended =
    groups.endedCount > 0 ? ` ${String(groups.endedCount)} ended membership(s) are not counted.` : '';
  return groups.current.length > 0 ? `In ${groups.current.join(', ')}.${ended}` : `In no room.${ended}`;
}

function wakeLine(identity: BotIdentityFacts): string {
  const how =
    identity.wakeWordSource === 'name'
      ? 'which follows its name'
      : identity.wakeWordSource === 'own'
        ? 'which you set'
        : 'the shared default, because it has none of its own';
  return `Answers to ${identity.wakeWord}, ${how}.`;
}

function picture(profile: BotOnboardingProfile): SafeHtml {
  return profile.avatarPath !== null
    ? html`<img
        class="av"
        src="/ai/onboarding/${String(profile.id)}/avatar"
        alt="The picture of ${profile.displayName}"
        loading="lazy"
      />`
    : html`<span class="av bot-ini" aria-hidden="true">${[...profile.displayName.trim()][0]?.toUpperCase() ?? '?'}</span>`;
}

function botRow(
  profile: BotOnboardingProfile,
  identity: BotIdentityFacts,
  editing: boolean,
  csrf: string,
): SafeHtml {
  const hosted = hostedIdentity(profile.id);
  const state = stateLine(profile, hosted);
  const rooms = roomsLine(profile, hosted);
  const wake = wakeLine(identity);
  return html`<div
    class="rw bot-row${editing ? ' bot-now' : ''}"
    id="bot-${String(profile.id)}"
    data-find="${profile.displayName}"
    data-hint="${truncate(`${wake} ${state} ${rooms}`, 200)}"
    data-bot-row="${String(profile.id)}"
  >
    ${picture(profile)}
    <div class="rl rl-wide">
      <span class="rn"
        ><span>${profile.displayName}</span>${editing ? tag('editing now', 'on') : ''}${stateTag(profile, hosted)}</span
      >
      <span class="rh">${wake}</span>
      <span class="rh">${state}</span>
      <span class="rh" data-bot-rooms>${rooms}</span>
      ${profile.avatarPath === null
        ? html`<span class="rh">No picture of its own: it wears the picture the service is set up with.</span>`
        : ''}
    </div>
    <div class="rc rc-free">
      ${editing
        ? html`<span class="mut">The other pages show this bot.</span>`
        : html`<form method="post" action="/console/select-bot" class="admin-action-form">
            <input type="hidden" name="_csrf" value="${csrf}" />
            <input type="hidden" name="returnTo" value="${HERE}" />
            <button type="submit" class="bt b2" name="botProfileId" value="${String(profile.id)}">
              Edit this bot
            </button>
          </form>`}
      ${textLink(`/engine/bot-setup?profile=${String(profile.id)}`, 'Its setup')}
    </div>
  </div>`;
}

export function registerBots(app: FastifyInstance, ctx: ViewContext): void {
  app.get(HERE, async (req, reply) => {
    const profiles = await listBotOnboardingProfiles(ctx.db);
    const csrf = req.session?.csrfToken ?? '';
    const selection = resolveSelectedBot(profiles, undefined, req.session?.selectedBotProfileId ?? null);
    const shared = ctx.interaction.get();
    const identities = await Promise.all(
      profiles.map(async (profile) =>
        botIdentity({
          avatarPath: profile.avatarPath,
          contactAddressLink: profile.contactAddressLink,
          overrides: await listSettingOverridesForBot(ctx.db, profile.id),
          shared,
          displayName: profile.displayName,
        }),
      ),
    );

    const adder = botAdder(csrf, HERE);
    reply.type('text/html');
    return page({
      title: 'Bots',
      active: 'system:bots',
      csrfToken: csrf,
      head: html`<script src="/assets/admin-setup-wizard.js" defer></script>`,
      body: html`${pageHead('system:bots', { add: addButton(adder) })}
      ${section({
        title: profiles.length === 1 ? '1 bot' : `${String(profiles.length)} bots`,
        id: 'bots',
        scope: 'all',
        purpose:
          'The bot you are editing is the one the other pages show and change. Choosing another is remembered for this sign-in only, and changes nothing about any bot.',
        rows:
          profiles.length === 0
            ? [
                row({
                  id: 'bot-none',
                  label: 'No bot yet',
                  hint: 'Nothing is stored. Add the first bot at the top right to get started.',
                }),
              ]
            : profiles.map((profile, index) =>
                botRow(
                  profile,
                  identities[index] as BotIdentityFacts,
                  profile.id === selection.selectedId,
                  csrf,
                ),
              ),
      })}${addScreen(adder)}`,
    });
  });
}
