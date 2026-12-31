/**
 * The Channel Bridge in the Admin Panel (CCB-S5-032, D-187; the pages as they stand
 * CCB-S6-035).
 *
 * One file, five addresses, because they share the bot, the channels and the room names:
 *
 *   /abilities/channel-bridge               the channels a bot is in, and under each the groups it
 *                                           goes into (CCB-S6-049; drawn by `bridge-channels.ts`)
 *   /abilities/channel-bridge/log           what was brought over, and what stopped
 *   /abilities/channel-bridge/diagnostics   the last run, the last failure, the size limit
 *   /publishing/announcements               whether a channel is public at all
 *   /publishing/retention/channel-media     how long a fetched file is kept
 *
 * ── TWO DECISIONS, TWO PAGES, AND EACH SAYS WHICH IT IS ──────────────────────
 *
 * Whether a channel's announcements are public is decided on Channel announcements, per
 * channel. Which stream shows a public channel is ticked on that stream's own page. The
 * operator walks "show a channel in the stream" across both, so each names the other at the
 * place where he would otherwise be stuck (D-235).
 *
 * ── WHAT IS NOT SETTABLE, AND SAID SO ────────────────────────────────────────
 *
 * The loop refusal (a bridge that can feed itself is not a preference) and the form of an
 * announcement of several posts (newest in full, up to four older as one line each, the
 * rest counted).
 *
 * Whether the ability is on for a bot is switched on All abilities; these pages state it and
 * link there.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ViewContext } from '../server.js';
import type { Queryable } from '../../db/pool.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import { letterOf, readFaces, withFace } from '../panel/faces.js';
import { byScript, wasAsked } from '../panel/ask.js';
import { addButton, addPage, addScreen, type Adder } from '../panel/add.js';
import {
  actionForm,
  factList,
  field,
  fmtDate,
  linkButton,
  notice,
  optionList,
  pageHead,
  row,
  section,
  statusTile,
  statusTiles,
  table,
  tag,
  textLink,
  truncate,
  type Control,
  type SelectOption,
  symbolFor,
} from './ui.js';
import { groupsOf, refuseLeftGroup } from '../panel/groups.js';
import { listEmbedInstances } from '../../db/embeds.js';
import { DEFAULT_ARCHIVE } from '../../archive/settings.js';
import { captureRoomState, refreshRoomsNow } from '../../capture/room-service.js';
import { recordMembershipChange } from '../../db/group-memberships.js';
import { forgetChannel } from '../../plugins/channel-bridge/membership.js';
import { channelArticle, channelRowId, channelRowsOf, channelViews, STEP_FORM } from './bridge-channels.js';
import { channelChoices, channelGroupIds } from './embed-channels.js';
import { lastFailure } from '../../capture/channel-state.js';
import { cleanPicture, readPicture } from '../../db/member-pictures.js';
import { log } from '../../log.js';
import { linkKeyOf, linkRefusal } from '../../plugins/channel-bridge/link.js';
import { channelKeyFor } from '../../plugins/channel-bridge/origin.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { resolveSelectedBot, type SelectedBot } from '../selected-bot.js';
import { switchOnStep, switchReturnTo } from './plugins.js';
import {
  bridgeForwardLog,
  whyWithoutFile,
  type BridgeMediaState,
  deleteBridgeMapping,
  dismissBridgePost,
  getBridgeMapping,
  getBridgePost,
  insertBridgeMapping,
  keepRoutes,
  keptRoutes,
  leaveOutUntil,
  listBridgeChannels,
  listBridgeMappings,
  listBridgeSuppressions,
  renumberBridgeChannel,
  setBridgeMappingEnabled,
  setWaitingRoute,
  updateBridgeMappingCadence,
  upsertBridgeChannel,
  type BridgeMapping,
  type ChannelIdentity,
  type ForwardKind,
  type SuppressionReason,
} from '../../plugins/channel-bridge/store.js';
import {
  countBridgeMessagesWithoutOrigin,
  listChannelPublications,
  setChannelPublication,
} from '../../plugins/channel-bridge/publication.js';
import { refuseMapping, refusalText } from '../../plugins/channel-bridge/loop.js';
import {
  AT_ONCE,
  NEW_PAIRING,
} from '../../plugins/channel-bridge/cadence.js';
import { bridgeDiagnostics, noteBridgeError } from '../../plugins/channel-bridge/bridge-log.js';
import { CHANNEL_BRIDGE_ID } from '../../plugins/channel-bridge/plugin.js';
import {
  CHANNEL_BRIDGE_DEFAULTS,
  MEDIA_RETENTION_MAX_DAYS,
  MEDIA_RETENTION_MIN_DAYS,
  type ChannelBridgeSettings,
} from '../../plugins/channel-bridge/settings.js';
import {
  BRIDGE_RETENTION_MARKER_KEY,
  countOrphanBridgeMedia,
  countSweepableBridgeMedia,
  localDay,
  retentionCutoff,
  sweepBridgeMedia,
} from '../../plugins/channel-bridge/media-retention.js';
import { bringNow, NothingBroughtError, olderPosts, settleLeftOut } from '../../plugins/channel-bridge/service.js';
import { bridgeJobDeps } from '../../queue/jobs/bridge.js';
import { fmtDay, fromField } from '../panel/clock.js';
import { getSetting, setSetting } from '../../db/settings.js';
import { applyPluginOverrides } from '../../plugins/scope.js';
import { isPluginEnabled } from '../../plugins/registry.js';
import { listPluginOverridesForBot } from '../../db/plugin-overrides.js';
import {
  connectBotToChannel,
  connectChannelAgain,
  discoverBotChannels,
  heldLinks,
  lookAtChannel,
  NotAChannelLinkError,
  removeBotFromChannel,
  type ChannelJoinResult,
  type HeldLink,
  type JoinHooks,
} from '../../bot/runtime/admin-actions.js';
import { describeChatError, plainServerError } from '../../bot/runtime/chat-error.js';
import { status } from '../status.js';
import { writeAudit } from '../../db/audit.js';
import { failureLine, isOurSentence, logFailure } from '../failure.js';

const CHANNELS = '/abilities/channel-bridge';
const LOG = '/abilities/channel-bridge/log';
const DIAGNOSTICS = '/abilities/channel-bridge/diagnostics';
const ANNOUNCEMENTS = '/publishing/announcements';
const RETENTION = '/publishing/retention/channel-media';
const STREAMS = '/publishing/streams';
const ABILITIES = '/abilities';

/** The step that switches the bridge on for the bot being edited, coming back to `pagePath`. */
function bridgeStep(
  v: { csrf: string; selection: SelectedBot; selectedBotId: number | null; botName: string | null },
  pagePath: string,
): SafeHtml | null {
  if (v.selectedBotId === null || v.botName === null) return null;
  return switchOnStep({
    pluginId: CHANNEL_BRIDGE_ID,
    botId: v.selectedBotId,
    botName: v.botName,
    csrf: v.csrf,
    returnTo: switchReturnTo(v.selection, pagePath),
  });
}

function bodyString(body: unknown, key: string): string {
  const value = (body as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' ? value : '';
}

function bodyInt(body: unknown, key: string): number | null {
  const raw = bodyString(body, key).trim();
  if (raw === '') return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

/** The rhythm a form sent. "At once" is a choice of its own and leaves the numbers unread. */
function rhythmOf(body: unknown): { intervalMinutes: number | null; messageCount: number | null } {
  if (bodyString(body, 'when') === 'at-once') return { intervalMinutes: AT_ONCE, messageCount: null };
  return { intervalMinutes: bodyInt(body, 'intervalMinutes'), messageCount: bodyInt(body, 'messageCount') };
}

/** How a post went into the group. */
const KIND_WORDS: Record<ForwardKind, string> = {
  featured: 'in full',
  summarized: 'as one line',
  edit: 'corrected',
  withdrawal: 'taken back',
};

/** A post that went out without its file says so, and why. */
function withoutFile(f: { kind: ForwardKind; fileNote: string | null; media: BridgeMediaState; mediaError: string | null }): SafeHtml | '' {
  const why = f.fileNote ?? whyWithoutFile(f.kind, f.media, f.mediaError);
  if (why === null) return '';
  return html`<div data-without-file>${tag(why.startsWith('It arrived as') ? 'as a file to download' : 'without its file', 'warn')} <span class="mut">${why}</span></div>`;
}

/** Why a post ended without ever being announced. */
const REASON_WORDS: Record<SuppressionReason, string> = {
  'aged-out': 'too old when its turn came',
  dismissed: 'dismissed here',
  'loop-refused': 'it was one of her own announcements coming back',
  'left-out': 'it was from before a group was switched on, and was left out',
};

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

function inForm(control: Control, action: string, csrf: string, hidden: Record<string, string> = {}): Control {
  return { ...control, html: rowForm(action, csrf, hidden, control.html) };
}

/** What is asked before posts from before would go out. */
function olderQuestion(n: number, group: string): { words: string; bring: string; leave: string; keep: string } {
  return {
    words: `${n === 1 ? '1 older post' : `${String(n)} older posts`} would go into ${group} right away. Bring ${n === 1 ? 'it' : 'them'} in?`,
    bring: n === 1 ? 'Bring it in' : 'Bring them in',
    leave: 'Start with the next post',
    keep: 'Keep it off',
  };
}

interface BridgeQuery {
  bot?: string;
  saved?: string;
  error?: string;
  /** "Nothing was joined, and here is why" - neither success nor fault (D-202). */
  notice?: string;
  groupLink?: string;
  /** The channel whose details stand open. */
  open?: string;
  /** Adding one, as a page of its own. */
  add?: string;
  channel?: string;
  dest?: string;
  since?: string;
  until?: string;
}

/**
 * The line a page shows after one of its forms was posted the plain way.
 *
 * FOUR STATES, BECAUSE THERE ARE FOUR (D-202). "Saved" means the step was taken; a refusal
 * says what was refused; a pasted group link is its own refusal with its own words; and
 * "nothing was joined, and here is why" is neither success nor fault. Rendering the last as
 * either of the first two is what cost the operator a morning.
 */
function said(q: BridgeQuery): SafeHtml {
  return html`${q.error ? notice('warn', 'Not done', q.error) : ''}
  ${q.groupLink ? notice('warn', 'Nothing was joined', q.groupLink) : ''}
  ${q.notice ? notice('plain', q.notice) : ''}
  ${q.saved !== undefined && !q.error ? notice('ok', 'Saved') : ''}`;
}

/**
 * Whether the bridge is on for the bot being edited. Stated, with the way to the switch: the
 * switch itself is on All abilities and nowhere else. While it is off, `step` is the button
 * that switches it on from here; when it is on, nothing of the step remains.
 */
function bridgeLine(botName: string | null, on: boolean, goesSomewhere: boolean, step: SafeHtml | null): SafeHtml {
  if (botName === null) {
    return notice(
      'plain',
      'You are looking at all bots',
      'Whether the Channel Bridge is on is decided per bot. Choose a bot in the top bar to see it here.',
      textLink(ABILITIES, 'All abilities'),
    );
  }
  if (on) {
    return notice(
      'plain',
      html`The Channel Bridge is on for ${botName}`,
      'It is switched on and off per bot on All abilities.',
      textLink(ABILITIES, 'All abilities'),
    );
  }
  return notice(
    goesSomewhere ? 'warn' : 'plain',
    html`The Channel Bridge is off for ${botName}`,
    goesSomewhere
      ? 'This bot has channels that go into groups, and brings nothing over: posts that arrive are not kept and nothing is announced.'
      : 'Posts that arrive from a channel are not kept and nothing is announced, until it is switched on for this bot.',
    step === null
      ? linkButton(ABILITIES, 'All abilities')
      : html`<span style="display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px"
          >${step}${textLink(ABILITIES, 'All abilities')}</span
        >`,
  );
}

/** The snippet for a block of announcements alone, offered as a stream's snippet is. */
function channelBlockSnippet(publicOrigin: string, instanceId: string, publicIds: string[]): string {
  const query = publicIds.map((p) => `c=${encodeURIComponent(p)}`).join('&');
  const src = `${publicOrigin}/embed/${instanceId}/channels${query ? `?${query}` : ''}`;
  return [
    `<iframe src="${src}" style="width:100%;border:0" title="Announcements" allow="fullscreen" allowfullscreen></iframe>`,
    `<script>addEventListener("message",e=>{if(e.origin==="${publicOrigin}"&&e.data&&e.data.cinderellaEmbedHeight)for(const f of document.querySelectorAll("iframe"))if(f.contentWindow===e.source)f.style.height=e.data.cinderellaEmbedHeight+"px"})</script>`,
  ].join('\n');
}

/** "1 of 1 archived announcements are public" is not a sentence anybody writes. */
function publishedLine(archived: number, published: number): string {
  const one = archived === 1;
  if (archived === 0) return 'Nothing was announced from it yet.';
  if (published === 0) {
    return one ? '1 announcement is kept, and it is not public.' : `${String(archived)} announcements are kept, none is public.`;
  }
  if (published === archived) {
    return one ? 'Its 1 announcement is public.' : `All ${String(archived)} announcements are public.`;
  }
  return `${String(published)} of ${String(archived)} announcements are public.`;
}

interface BridgeRetentionFacts {
  sweepable: { rows: number; bytes: number };
  orphans: { files: number; bytes: number; pastBound: number; pastBoundBytes: number };
  stored: { rows: number; bytes: number };
  sweptSoFar: number;
  lastSweepDay: string | null;
  cutoffIso: string;
  /**
   * False when this process has no bridge media root (a harness or preview config
   * without one): the row counts still render, the disk half says so honestly, and the
   * page does not 500 - which is how the D-212 look found this field's reason to exist.
   */
  diskReadable: boolean;
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${String(n)} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let v = n;
  let unit = 'B';
  for (const u of units) {
    v /= 1024;
    unit = u;
    if (v < 1024) break;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${unit}`;
}

async function loadBridgeRetentionFacts(
  db: Queryable,
  bridgeMediaRoot: string | undefined,
  settings: ChannelBridgeSettings,
): Promise<BridgeRetentionFacts> {
  const now = new Date();
  const cutoff = retentionCutoff(now, settings.mediaRetentionDays);
  const sweepable = await countSweepableBridgeMedia(db, cutoff);
  const diskReadable = typeof bridgeMediaRoot === 'string' && bridgeMediaRoot !== '';
  const orphans = diskReadable
    ? await countOrphanBridgeMedia(db, bridgeMediaRoot, cutoff)
    : { files: 0, bytes: 0, pastBound: 0, pastBoundBytes: 0 };
  const { rows: storedRows } = await db.query<{ n: string; bytes: string | null }>(
    `SELECT count(*) AS n, COALESCE(sum(media_size), 0)::text AS bytes
       FROM cinderella_bridge_posts WHERE media_state = 'stored'`,
  );
  const { rows: sweptRows } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM cinderella_bridge_posts WHERE media_state = 'swept'`,
  );
  const marker = await getSetting(db, BRIDGE_RETENTION_MARKER_KEY);
  return {
    sweepable,
    orphans,
    stored: { rows: Number(storedRows[0]?.n ?? 0), bytes: Number(storedRows[0]?.bytes ?? 0) },
    sweptSoFar: Number(sweptRows[0]?.n ?? 0),
    lastSweepDay: typeof marker === 'string' ? marker : null,
    cutoffIso: fmtDay(cutoff),
    diskReadable,
  };
}

export function registerBridge(app: FastifyInstance, ctx: ViewContext): void {
  const { db, plugins } = ctx;

  /**
   * What every one of the six pages needs: the bot being edited, whether the bridge is on for
   * it, its channels and the names of its rooms.
   */
  const load = async (req: FastifyRequest<{ Querystring: BridgeQuery }>) => {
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

    // THE ROWS, NOT THE CACHE (the CCB-S5-011 lesson, same as the abilities list): a cold
    // cache answers fail-closed and the first render would show the ability off when the
    // operator just turned it on.
    const shared = plugins.getStates();
    const overrides = selectedBotId === null ? [] : await listPluginOverridesForBot(db, selectedBotId);
    const enabledHere =
      selectedBotId !== null && isPluginEnabled(applyPluginOverrides(shared, overrides), CHANNEL_BRIDGE_ID);

    // ── A CHANNEL WHOSE GROUP THE CORE NO LONGER HAS IS NOT A SOURCE (D-204) ──
    //
    // `cinderella_bridge_channels` is keyed on the core's LOCAL group id, and that id does
    // not survive a rejoin: the failed morning attempt left group 7 and the real
    // subscription arrived as group 9, so this list offered "CIND3R3LLA News" TWICE. The
    // operator picked the dead one, and the tick then ran 1516 times, succeeding every time,
    // looking for posts on a channel that receives nothing.
    //
    // This is the guard for every way a group id goes stale, and it is derived from the core
    // rather than stored: a channel is offered only while the bot still holds a record of
    // its group.
    const allChannels = selectedBotId === null ? [] : await listBridgeChannels(db, selectedBotId);
    const liveGroupIds = new Set(
      captureRoomState()
        .rooms.flatMap((r) => r.records)
        .filter((rec) => rec.botProfileId === selectedBotId)
        .map((rec) => rec.groupId),
    );
    // With no room index yet (the bot is not running) nothing is filtered, because an empty
    // index would otherwise hide every channel and read as "you have none".
    const channels =
      liveGroupIds.size === 0 ? allChannels : allChannels.filter((c) => liveGroupIds.has(c.sourceGroupId));

    // ── NAME FIRST, NUMBER BESIDE IT (CCB-S5-041) ──────────────────────────
    //
    // The group picker offered "group 8" and nothing else, so the operator picked his room
    // by typing a number he had learned from a log line, and that number had been 4 that
    // morning, before a rejoin moved it. Both are shown everywhere: the NAME first because
    // it is what he thinks in, the number beside it because it is what the logs speak.
    const groups = await groupsOf(db, selectedBotId);
    const labels = new Map([...groups.current, ...groups.left].map((g) => [g.groupId, g.label]));
    /** `Cyb3rD3sk (group 8)`, and in words where no record holds a name. */
    const withId = (groupId: number): string =>
      labels.get(groupId) ?? `A group whose name was not kept (group ${String(groupId)})`;
    /** The channels this bot is in NOW. A record of one it left can never bring a post again. */
    const inNow = new Set(
      captureRoomState()
        .rooms.flatMap((r) => r.records)
        .filter((rec) => rec.botProfileId === selectedBotId && rec.current)
        .map((rec) => rec.groupId),
    );

    const mappings = selectedBotId === null ? [] : await listBridgeMappings(db, selectedBotId);
    return {
      faces: await readFaces(db),
      csrf,
      selection,
      selectedBotId,
      botName,
      /** Whether the bot has a picture, its own or the deployment's. */
      hasFace: Boolean(botProfiles.find((b) => b.id === selectedBotId)?.avatarPath ?? ctx.cfg.avatarPath),
      tabQuery,
      enabledHere,
      allChannels,
      channels,
      groups,
      inNow,
      withId,
      mappings,
    };
  };

  const head = (tab: string, tabQuery: string | undefined): SafeHtml =>
    pageHead('abilities:channel-bridge', { tab, ...(tabQuery ? { tabQuery } : {}) });

  /** What is said in place of a section's controls while no bot is chosen. */
  const CHOOSE_A_BOT = 'This is set per bot. Choose a bot in the top bar first.';

  /* ── Channels ────────────────────────────────────────────────────────────── */

  /** What adding a channel asks for: the link, and where its posts should go. */
  const adder = (v: Awaited<ReturnType<typeof load>>): Adder => {
    const groups = v.groups.current;
    const bot = v.botName ?? 'This bot';
    const face = v.faces.group([], '?').value.replace(/^<span class="face"/, '<span class="face" data-found-face');
    return {
      id: 'add',
      label: 'Add a channel',
      lead: 'In SimpleX, open the channel, tap its name and copy its link. Paste it here.',
      page: 'abilities:channel-bridge',
      at: CHANNELS,
      query: v.tabQuery,
      action: '/bridge/add',
      csrf: v.csrf,
      hidden: { botProfileId: String(v.selectedBotId ?? '') },
      save: 'Add this channel',
      later: true,
      formId: 'add-channel',
      blocked: v.selectedBotId === null ? CHOOSE_A_BOT : null,
      body: html`<input class="big" type="text" name="link" required placeholder="https://smp.simplex.im/c#..." aria-label="Link of the channel" autocomplete="off" autocapitalize="off" spellcheck="false" data-link />
        <div class="errw"><p class="err" role="alert" data-link-said></p></div>
        <div class="unf" data-found>
          <div>
            <div class="fnd" data-found-channel>
              ${raw(face)}<span><b data-found-name></b><span data-found-what>A SimpleX channel. Its posts are public already: the servers that pass them on can read them.</span></span>
            </div>
            <h3>Where should its posts go?</h3>
            ${groups.length === 0
              ? html`<p class="lead">${v.groups.known ? `${bot} is in no group yet. The channel can be added all the same; a group is switched on in the list afterwards.` : 'She is not running, so nothing can be joined right now.'}</p>`
              : groups.map(
                  (g, i) => html`<label class="pick"
                    >${v.faces.group([g.groupId], g.name ?? g.label)}<span>${groups.filter((x) => x.name === g.name).length > 1 ? g.label : (g.name ?? g.label)}</span
                    ><span class="sw"
                      ><input type="checkbox" role="switch" name="into" value="${String(g.groupId)}" data-name="${g.name ?? g.label}" ${i === 0 ? raw('checked') : ''} /><span class="trk"></span
                      ><span class="knb"></span></span
                  ></label>`,
                )}
            <p class="fs-n">Posts from before are left out: what is written from now on goes in.</p>
          </div>
        </div>`,
      steps: html`<div class="pg mid" data-add-step="connecting">
        <div class="link" data-wire>
          ${raw(face.replace('data-found-face', 'data-wire-face'))}<span class="wire" aria-hidden="true"></span
          >${v.hasFace ? html`<img class="face" src="/ai/onboarding/${String(v.selectedBotId)}/avatar" alt="" />` : html`<span class="face" aria-hidden="true">${letterOf(bot)}</span>`}
        </div>
        <h2 data-step-title tabindex="-1">Connecting</h2>
        <p class="lead" data-step-said data-bot="${bot}"></p>
        <div class="errw"><p class="err" role="alert" data-step-error></p></div>
        <div class="unf" data-step-again>
          <div>
            <div class="do">
              <button type="button" class="bt b1 solid" data-try-again>Try again</button>
              <button type="button" class="bt b2" data-add-close>Close</button>
            </div>
          </div>
        </div>
      </div>`,
    };
  };

  app.get<{ Querystring: BridgeQuery }>(CHANNELS, async (req, reply) => {
    const v = await load(req);
    const a = adder(v);
    reply.type('text/html');
    const frame = {
      title: 'Channel Bridge',
      active: 'abilities:channel-bridge',
      csrfToken: v.csrf,
      botSwitcher: { ...v.selection, returnTo: CHANNELS, scope: 'mixed' as const },
    };
    if (req.query.add !== undefined) return page({ ...frame, body: addPage(a, req.query.error) });

    const rows =
      v.selectedBotId === null
        ? []
        : await channelRowsOf(db, v.selectedBotId, v.enabledHere, ctx.archive.get().categories.bridge);
    const views =
      v.selectedBotId === null
        ? []
        : await channelViews(db, rows, {
            botProfileId: v.selectedBotId,
            bridgeOn: v.enabledHere,
            groups: v.groups,
            running: v.groups.known,
          });
    const list =
      v.selectedBotId === null
        ? html`<p class="none">${CHOOSE_A_BOT}</p>`
        : views.length === 0
          ? html`<p class="none">No channel yet. Add the first one at the top right.</p>`
          : html`${views.map((x) =>
              channelArticle(
                x,
                {
                  csrf: v.csrf,
                  botProfileId: v.selectedBotId as number,
                  botName: v.botName ?? 'This bot',
                  faces: v.faces,
                  groupsKnown: v.groups.known,
                  tabQuery: v.tabQuery,
                },
                req.query.open === String(x.row.groupId) || (req.query.open !== undefined && x.row.choice.holders.some((h) => String(h.groupId) === req.query.open)),
              ),
            )}`;

    return page({
      ...frame,
      head: html`<script src="/assets/admin-channels.js" defer></script>`,
      body: html`${pageHead('abilities:channel-bridge', {
        tab: 'channels',
        ...(v.tabQuery ? { tabQuery: v.tabQuery } : {}),
        add: v.selectedBotId === null ? null : addButton(a),
      })}${said(req.query)}
      ${v.enabledHere ? '' : bridgeLine(v.botName, false, v.mappings.some((m) => m.enabled), bridgeStep(v, CHANNELS))}
      <div class="chs bleed" id="channels">${list}</div>
      <form id="${STEP_FORM}" method="post" action="/bridge/channels/refresh" hidden>
        <input type="hidden" name="_csrf" value="${v.csrf}" />
        <input type="hidden" name="botProfileId" value="${String(v.selectedBotId ?? '')}" />
      </form>
      ${v.selectedBotId === null ? '' : addScreen(a)}`,
    });
  });

  /** The states alone, for the page's script while one of them is connecting. */
  app.get<{ Querystring: BridgeQuery }>(`${CHANNELS}/state.json`, async (req) => {
    const v = await load(req);
    if (v.selectedBotId === null) return { channels: {}, why: {} };
    const { rooms } = captureRoomState();
    const choices = await channelChoices(db, rooms, { groupIds: [], channelIds: [] }, () => true, v.selectedBotId);
    const records = rooms.flatMap((r) => r.records).filter((r) => r.botProfileId === v.selectedBotId);
    const all = choices.flatMap((c) => c.holders.map((h) => ({ id: String(h.groupId), state: c.joined, why: lastFailure(records.filter((r) => r.groupId === h.groupId)) })));
    return {
      channels: Object.fromEntries(all.map((x) => [x.id, x.state])),
      why: Object.fromEntries(all.filter((x) => x.why !== null).map((x) => [x.id, x.why])),
    };
  });

  /**
   * What a pasted link is, before anything is joined: refused in words, or the channel's own name and
   * picture as the core reads them, and the groups it went into the last time. The link is in the
   * body and never in an address, because it lets anybody in who has it.
   */
  app.post<{ Body: Record<string, unknown> }>('/bridge/look', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const botProfileId = bodyInt(req.body, 'botProfileId');
    const link = bodyString(req.body, 'link').trim();
    if (botProfileId === null) return { why: 'Choose a bot in the top bar first.' };
    if (link === '') return { why: '' };
    const refused = linkRefusal(link);
    if (refused !== null) return { why: refused };
    let seen;
    try {
      seen = await lookAtChannel(botProfileId, link);
    } catch (err) {
      return { why: err instanceof NotAChannelLinkError ? err.message : reportActionFailure('reading a channel link', botProfileId, err) };
    }
    const bot = (await listBotOnboardingProfiles(db)).find((b) => b.id === botProfileId)?.displayName ?? 'This bot';
    if (seen.state !== 'new') {
      return {
        why: seen.state === 'in' ? `${bot} is in "${seen.name}" already. It is in the list.` : `${bot} is connecting to "${seen.name}" already. Its row in the list says when it is done.`,
      };
    }
    let picture: string | null = null;
    const read = readPicture(seen.image);
    if (read !== null) {
      try {
        picture = `data:image/jpeg;base64,${(await cleanPicture(read.bytes)).toString('base64')}`;
      } catch (err) {
        log.warn(`Channel bridge: the picture behind a link cannot be read, its first letter stands there (${describeChatError(err)}).`);
      }
    }
    const before = [
      ...(seen.groupId === null ? [] : (await listBridgeMappings(db, botProfileId)).filter((m) => m.sourceGroupId === seen.groupId)),
      ...(await keptRoutes(db, botProfileId, identityOf({ full: seen.fullLink, short: seen.shortLink }, link))),
    ];
    return { name: seen.name, letter: letterOf(seen.name), picture, before: before.length > 0 ? before.filter((r) => r.enabled).map((r) => r.destGroupId) : null };
  });

  /* ── What was brought over ───────────────────────────────────────────────── */

  app.get<{ Querystring: BridgeQuery }>(LOG, async (req, reply) => {
    const v = await load(req);

    // Both fields are filled in the browser's time and read in it.
    const since = fromField(req.query.since ?? '');
    const until = fromField(req.query.until ?? '');
    // The filter, straight off the address. The channel choices come from the record's own
    // origin values, which is the proof that field is fit for the website to filter by.
    const filter = {
      ...(req.query.channel ? { channelKey: req.query.channel } : {}),
      ...(req.query.dest ? { destGroupId: Number.parseInt(req.query.dest, 10) } : {}),
      ...(since ? { since } : {}),
      ...(until ? { until } : {}),
      limit: 50,
    };
    const forwards = await bridgeForwardLog(db, filter);
    const channelNames = new Map(forwards.map((f) => [f.origin.channelKey, f.origin.channelName]));
    const suppressions = await listBridgeSuppressions(db, 20);
    // A filter looks back, so here a group she has left can be chosen like any other.
    const everyGroup = await groupsOf(db, null);
    const destOptions: SelectOption[] = [
      ['', 'Every group'],
      ...everyGroup.current.map((g) => [String(g.groupId), g.label, { face: v.faces.mark([g.groupId], g.name ?? g.label) }] as const),
      ...everyGroup.left.map((g) => [String(g.groupId), g.label, { group: everyGroup.known ? 'No longer in these groups' : 'Recorded before', face: v.faces.mark([g.groupId], g.name ?? g.label) }] as const),
    ];
    const names = new Map([...everyGroup.current, ...everyGroup.left].map((g) => [g.groupId, g.label]));
    const filtered = Boolean(req.query.channel || req.query.dest || req.query.since || req.query.until);

    const brought = section({
      title: 'Brought over',
      id: 'brought',
      purpose: 'The newest 50 announcements made from channel posts, by every bot. Narrow them by channel, group or time.',
      scope: 'all',
      body: html`<form method="get" action="${LOG}" class="bk-filter">
          ${v.selection.fromUrl ? html`<input type="hidden" name="bot" value="${String(v.selectedBotId ?? 'shared')}" />` : ''}
          <label
            ><span>Channel</span
            ><span class="fw"
              ><select class="fd" name="channel">
                <option value="">Every channel</option>
                ${[...channelNames].map(
                  ([key, name]) =>
                    html`<option value="${key}" ${req.query.channel === key ? raw('selected') : ''}>${name}</option>`,
                )}
              </select></span
            ></label
          >
          <label
            ><span>Group</span
            ><span class="fw"
              ><select class="fd" name="dest">
                ${optionList(destOptions, req.query.dest ?? '')}
              </select></span
          ></label>
          <label
            ><span>From</span
            ><span class="fw"><input class="fd" type="datetime-local" name="since" value="${req.query.since ?? ''}" /></span
          ></label>
          <label
            ><span>Until</span
            ><span class="fw"><input class="fd" type="datetime-local" name="until" value="${req.query.until ?? ''}" /></span
          ></label>
          <button type="submit" class="bt b2">Show</button>
          ${filtered ? html`<a class="tb" href="${LOG}${v.tabQuery ? `?${v.tabQuery}` : ''}">Show everything</a>` : ''}
        </form>
        ${forwards.length === 0
          ? html`<div class="cb mut">
              ${filtered ? 'Nothing that was brought over fits this.' : 'Nothing was brought over yet.'}
            </div>`
          : table(
              ['When', 'How', 'Channel', 'Group', 'Post'],
              forwards.map(
                (f) => html`<tr>
                  <td class="bk-nw">${fmtDate(f.sentAt.toISOString())}</td>
                  <td>${tag(KIND_WORDS[f.kind])}</td>
                  <td>${withFace(v.faces.channel(f.origin.channelKey, f.origin.channelName, true), f.origin.channelName)}</td>
                  <td class="mut">${withFace(
                    v.faces.group([f.destGroupId], names.get(f.destGroupId) ?? '?', true),
                    names.get(f.destGroupId) ?? v.withId(f.destGroupId),
                  )}</td>
                  <td>${truncate(f.postText, 100)}${withoutFile(f)}</td>
                </tr>`,
              ),
              760,
            )}`,
    });

    const stopped = section({
      title: 'Stopped without being announced',
      id: 'stopped',
      purpose:
        'The newest 20 posts that ended without ever being announced, and why. A post never ends silently: the bridge cannot stop one without writing a line here.',
      scope: 'all',
      body:
        suppressions.length === 0
          ? html`<div class="cb mut">Nothing was stopped.</div>`
          : table(
              ['When', 'Why', 'Post'],
              suppressions.map(
                (s) => html`<tr>
                  <td class="bk-nw">${fmtDate(s.at.toISOString())}</td>
                  <td>${tag(REASON_WORDS[s.reason])}</td>
                  <td>${truncate(s.postText, 100)}</td>
                </tr>`,
              ),
              560,
            ),
    });

    reply.type('text/html');
    return page({
      title: 'Channel Bridge',
      active: 'abilities:channel-bridge',
      csrfToken: v.csrf,
      botSwitcher: { ...v.selection, returnTo: LOG, scope: 'mixed' },
      body: html`${head('log', v.tabQuery)}${said(req.query)}${brought}${stopped}`,
    });
  });

  /* ── Diagnostics ─────────────────────────────────────────────────────────── */

  app.get<{ Querystring: BridgeQuery }>(DIAGNOSTICS, async (req, reply) => {
    const v = await load(req);
    const settings = plugins.channelBridgeSettings();
    const diag = bridgeDiagnostics();

    const lastRun = section({
      title: 'The last run',
      id: 'last-run',
      purpose:
        'The bridge looks about once a minute for posts whose turn has come. Both lines are kept in memory and start empty when she is restarted.',
      scope: 'all',
      body: factList([
        [
          'Last run',
          diag.lastTickAt === null ? 'Not since she started' : fmtDate(new Date(diag.lastTickAt).toISOString()),
        ],
        [
          'Last failure',
          diag.lastError === null
            ? 'None since she started'
            : `${fmtDate(new Date(diag.lastError.at).toISOString())}, ${diag.lastError.where}: ${diag.lastError.message}`,
        ],
      ]),
    });

    const again =
      v.selectedBotId === null
        ? ''
        : section({
            title: 'The list of channels',
            id: 'list',
            purpose: 'It follows what the bot is in by itself: when it joins, when it leaves, and at every start.',
            scope: 'bot',
            botName: v.botName,
            rows: [
              row({
                label: 'Read the list again',
                id: 'channels-refresh',
                hint: 'Asks the chat program which channels this bot is in, and brings the list up to date.',
                control: actionForm({
                  action: '/bridge/channels/refresh',
                  csrf: v.csrf,
                  label: 'Read the list again',
                  fields: { botProfileId: String(v.selectedBotId) },
                }),
              }),
            ],
          });

    const files = section({
      title: 'Files that come with a post',
      id: 'files',
      purpose:
        'A picture or file is fetched when its post arrives, because the servers that carry it drop it after about 48 hours. She keeps her own copy so that a later turn can still send it.',
      scope: 'all',
      form: { action: '/bridge/settings', csrf: v.csrf },
      rows: [
        row({
          label: 'How long her copy is kept',
          id: 'files-kept',
          hint: 'Set with the other time limits, under Retention.',
          control: textLink(RETENTION, 'Retention, Channel media'),
        }),
      ],
      advanced: [
        row({
          label: 'Largest file fetched',
          hint: `Now ${fmtBytes(settings.maxFileBytes)}. A post with a larger file is brought over as text alone, and the log says so with the reason.`,
          control: field.number('maxFileBytes', settings.maxFileBytes, {
            min: 65536,
            max: 1073741824,
            unit: 'bytes',
            def: CHANNEL_BRIDGE_DEFAULTS.maxFileBytes,
            defText: `${String(CHANNEL_BRIDGE_DEFAULTS.maxFileBytes)} bytes (${fmtBytes(CHANNEL_BRIDGE_DEFAULTS.maxFileBytes)})`,
          }),
        }),
      ],
    });

    reply.type('text/html');
    return page({
      title: 'Channel Bridge',
      active: 'abilities:channel-bridge',
      csrfToken: v.csrf,
      botSwitcher: { ...v.selection, returnTo: DIAGNOSTICS, scope: 'mixed' },
      body: html`${head('diagnostics', v.tabQuery)}${said(req.query)}
      ${bridgeLine(v.botName, v.enabledHere, v.mappings.length > 0, bridgeStep(v, DIAGNOSTICS))}${lastRun}${again}${files}`,
    });
  });

  /* ── Publishing, Channel announcements ───────────────────────────────────── */

  /**
   * Whether a channel is public, per channel (CCB-S5-043, D-215).
   *
   * "An operator will assume [switching it off removes what was published]. It must either be
   * true or be denied on the page." It IS true: publication is worked out on every read, so
   * the page states it as a fact.
   *
   * The counts are read through the same view a visitor reads. A count computed from the
   * switch would say "3 public" for three announcements the quarantine had withheld.
   *
   * The switch is keyed on the CHANNEL and not on a bot's record of it, so the list is not
   * filtered by the bot being edited: two bots in one channel are in ONE channel, and one
   * decision covers it, which is also what makes the decision survive a rejoin.
   */
  app.get<{ Querystring: BridgeQuery }>(ANNOUNCEMENTS, async (req, reply) => {
    const v = await load(req);
    const botField = String(v.selectedBotId ?? '');
    const publications = await listChannelPublications(db);
    // FROM `allChannels`, NOT the usable list. The usable list is filtered by the live room
    // index (D-204), so building this from it labelled every one of THIS bot's own channels
    // "known to another bot" the moment the index had not resolved them.
    const knownToThisBot = new Set(v.allChannels.map((c) => c.channelKey));
    const usableKeys = new Set(v.channels.map((c) => c.channelKey));
    const unattributed = await countBridgeMessagesWithoutOrigin(db);
    const inStream = ctx.archive.get().categories.bridge;
    const publicOrigin = ctx.adminCfg.publicOrigin.replace(/\/+$/, '');
    const instances = (await listEmbedInstances(db)).map((i) => ({
      id: i.id,
      name: i.name,
      channelIds: i.settings.channelIds,
      // It shows every group and ticked no channel, so the one switch below decides for it.
      every: i.settings.groupIds.length === 0 && i.settings.channelIds.length === 0,
    }));
    const every = instances.filter((i) => i.every);
    const links = (list: readonly { id: string; name: string }[]): SafeHtml[] =>
      list.map((i, n) => html`${n > 0 ? ', ' : ''}<a href="${STREAMS}/${i.id}">${i.name}</a>`);
    const published = publications.filter((p) => p.publish);
    const first = instances[0];

    const which = notice(
      'plain',
      'This page decides whether a channel is public at all',
      html`Which stream shows a public channel is chosen on the stream itself: on
        <a href="${STREAMS}">Streams and embeds</a>, open the stream and tick the channel under "Channels in
        this stream". The posts are your own text from a channel, so no member is asked for consent.`,
    );

    const channelSections =
      publications.length === 0
        ? [
            section({
              title: 'Channels',
              id: 'channels',
              purpose: 'A channel appears here as soon as a bot is in it.',
              scope: 'Each channel, for all bots',
              rows: [
                row({
                  label: 'No channel is known yet',
                  id: 'channels-none',
                  hint: 'A bot joins a channel under Abilities, Channel Bridge.',
                  control: textLink(CHANNELS, 'Channel Bridge, Channels'),
                }),
              ],
            }),
          ]
        : publications.map((p, n) => {
            const label = p.channelName || p.channelKey;
            const id = `channel-${String(n + 1)}`;
            const ticked = instances.filter((i) => i.channelIds.includes(p.publicId));
            const hidden = { channelKey: p.channelKey, botProfileId: botField };
            const holder = p.orphaned
              ? 'No bot is in this channel any more, so nothing new arrives. The decision is kept for what it brought, and for joining it again.'
              : !knownToThisBot.has(p.channelKey)
                ? 'Another bot is in this channel, not the one you are editing. The switch acts on the channel all the same.'
                : usableKeys.has(p.channelKey)
                  ? ''
                  : `${v.botName ?? 'This bot'} holds only a left-over record of it, so nothing new arrives through this bot until it joins again. What was announced is not affected, and this switch still decides about it.`;
            return section({
              title: label,
              id,
              face: v.faces.channel(p.channelKey, label),
              purpose: `${publishedLine(p.archived, p.published)} What you decide here holds for this channel, whichever bot is in it.`,
              scope: 'This channel, for all bots',
              rows: [
                row({
                  label: 'Public on the website',
                  id: `${id}-public`,
                  hint: `On, anybody can read what was announced from this channel. Off removes it from every stream and from the block on the next page load. Nothing is left behind.${p.orphaned ? ` ${holder}` : ''}`,
                  control: inForm(
                    field.toggle('publish', p.publish, {
                      value: 'on',
                      on: 'Public',
                      off: 'Not public',
                      label: `Publish ${label} on the website`,
                    }),
                    '/bridge/publication/publish',
                    v.csrf,
                    hidden,
                  ),
                }),
                row({
                  label: 'Where it is shown',
                  id: `${id}-where`,
                  wideText: true,
                  hint: !p.publish
                    ? ticked.length > 0
                      ? html`Nowhere yet, because it is not public. It is already ticked in the
                          stream${ticked.length === 1 ? '' : 's'} ${links(ticked)}, so it appears there as soon as "Public
                          on the website" is switched on above and saved.`
                      : html`Nowhere, because it is not public. Switch "Public on the website" on above and save.
                          Then open a stream on <a href="${STREAMS}">Streams and embeds</a> and tick it under "Channels in
                          this stream".`
                    : ticked.length > 0
                      ? html`In the stream${ticked.length === 1 ? '' : 's'} ${links(ticked)}, where it is ticked, and in the block
                          of announcements below.`
                      : html`Public, and ticked in no stream yet. To put it into one, open the stream on
                          <a href="${STREAMS}">Streams and embeds</a> and tick it under "Channels in this stream". It is
                          already in the block of announcements below${every.length > 0 && inStream
                            ? html`, and in ${links(every)}, which ${every.length === 1 ? 'shows' : 'show'} every public
                                channel`
                            : ''}.`,
                  ...(!p.orphaned && holder !== '' ? { warn: holder } : {}),
                  ...(p.publish ? { control: linkButton(STREAMS, 'Streams and embeds') } : {}),
                }),
                row({
                  label: 'Shown as',
                  id: `${id}-name`,
                  hint: 'Without its name, a post keeps every word, the line saying where it came from loses the name, the channel is not offered as a filter, and its posts cannot be found by searching the stream. For a channel that is not yours to advertise.',
                  control: inForm(
                    field.select(
                      'anonymise',
                      p.anonymise ? 'on' : 'off',
                      [
                        ['off', 'With its name'],
                        ['on', 'Without its name'],
                      ],
                      { def: 'off', label: `How ${label} is shown` },
                    ),
                    '/bridge/publication/anonymise',
                    v.csrf,
                    hidden,
                  ),
                }),
                row({
                  label: 'Visitors may open this channel',
                  id: `${id}-open`,
                  hint: 'On, the name of the channel in a stream leads to the channel, so that a visitor can join it in SimpleX. The link then stands on the public page, and nowhere else.',
                  ...(p.anonymise
                    ? { warn: 'It has no effect right now: the channel is shown without its name, and without its link.' }
                    : p.link === null
                      ? { warn: 'It has no effect right now: SimpleX has not told the bot a link of this channel yet.' }
                      : {}),
                  control: inForm(
                    field.toggle('openLink', p.openLink, { value: 'on', label: `Visitors may open ${label}` }),
                    '/bridge/publication/open',
                    v.csrf,
                    hidden,
                  ),
                }),
                row({
                  label: 'In the records',
                  id: `${id}-key`,
                  wideText: true,
                  hint: html`Key <code>${p.channelKey}</code>${p.publish
                      ? html`. Number for a block of this channel alone: <code>${p.publicId}</code>`
                      : ''}`,
                }),
              ],
            });
          });

    /*
      THE SWITCH IS HERE, NOT ONLY NAMED HERE (CCB-S5-050, D-235). An earlier page stated this
      setting and sent the operator elsewhere to change it; he read the state as the feature
      being unavailable. It is the archive's `categories.bridge`, and this is its one place.
    */
    const snippet = (title: string, text: string): SafeHtml =>
      html`<div class="cb">
        <p class="sm mut">${title}</p>
        <div class="code bk-snip">${text}</div>
      </div>`;
    const where = section({
      title: 'Where announcements appear',
      id: 'where',
      purpose: 'Two places besides a stream with a ticked channel: streams that show everything, and a block of announcements alone.',
      scope: 'all',
      rows: [
        row({
          label: 'In streams that show every group',
          id: 'in-stream',
          hint: html`For a stream that shows every group and has no channel ticked
            (${every.length > 0 ? links(every) : 'there is none at the moment'}): on, it shows the announcements of
            every public channel beside members' messages, each time they were repeated. A stream with a ticked
            channel does not follow this switch: there the ticks decide. A stream limited to groups, with no
            channel ticked, shows no channel posts.`,
          control: inForm(
            field.toggle('value', inStream, {
              value: 'on',
              on: 'Shown',
              off: 'Not shown',
              def: DEFAULT_ARCHIVE.categories.bridge,
              label: 'Show announcements in streams that show every group',
            }),
            '/bridge/in-stream',
            v.csrf,
            { botProfileId: botField },
          ),
        }),
        row({
          label: 'As a block of their own',
          id: 'block',
          wideText: true,
          hint: 'Announcements and nothing else, for a website that wants no member messages: a message from a member cannot appear in it. It shows the words only, without pictures or files, and it does not update by itself: a change made here reaches it on the next page load.',
          ...(first === undefined
            ? {
                blocked: html`A block is served through a stream.
                  <a href="${STREAMS}">Create a stream on Streams and embeds</a> first; the snippet then appears
                  here.`,
              }
            : published.length === 0
              ? { blocked: 'No channel is public yet, so the block would be empty. Switch a channel to public above first.' }
              : {}),
        }),
        row({
          label: 'Pictures and files',
          id: 'pictures',
          wideText: true,
          hint: 'A stream with the channel ticked shows them, in a cleaned copy without metadata. The block of announcements shows the words only.',
        }),
        unattributed > 0
          ? row({
              label: `${String(unattributed)} older announcement${unattributed === 1 ? ' belongs' : 's belong'} to no channel`,
              id: 'unattributed',
              wideText: true,
              hint: `${unattributed === 1 ? 'It' : 'They'} can never be published. The channel each came from was once recorded only beside the group it went into, and that record was removed with one of the two before the channel was written onto the announcement itself. ${unattributed === 1 ? 'It stays' : 'They stay'} in the archive, not public, and no switch reaches ${unattributed === 1 ? 'it' : 'them'}.`,
            })
          : null,
      ],
      body:
        first === undefined
          ? html``
          : html`${snippet(
              `Paste into the page: every public channel (${String(published.length)}), served through ${first.name}`,
              channelBlockSnippet(publicOrigin, first.id, []),
            )}
            ${published.map((p) =>
              snippet(`Only ${p.channelName || p.channelKey}`, channelBlockSnippet(publicOrigin, first.id, [p.publicId])),
            )}
            <div class="cb mut"><p>
              For a block with several channels but not all, repeat <code>c=</code> and the channel's number in the
              address, once per channel. Each channel's number is under "In the records" above. The second line of
              a snippet keeps the block as tall as its content.
            </p></div>`,
    });

    reply.type('text/html');
    return page({
      title: 'Announcements block',
      active: 'publishing:announcements',
      csrfToken: v.csrf,
      botSwitcher: { ...v.selection, returnTo: ANNOUNCEMENTS, scope: 'shared' },
      body: html`${pageHead('publishing:announcements')}${said(req.query)}${which}
      ${v.botName !== null && !v.enabledHere
        ? bridgeLine(v.botName, false, v.mappings.length > 0, bridgeStep(v, ANNOUNCEMENTS))
        : ''}
      ${channelSections}${where}`,
    });
  });

  /* ── Publishing, Retention, Channel media ────────────────────────────────── */

  app.get<{ Querystring: BridgeQuery }>(RETENTION, async (req, reply) => {
    const v = await load(req);
    const settings = plugins.channelBridgeSettings();
    // THE COUNT COMES FIRST (CCB-S5-064, the D-240 rule): it is worked out and shown before
    // any switch is touched, so the operator reads what a sweep would do before anything can
    // do it.
    const facts = await loadBridgeRetentionFacts(db, ctx.cfg.bridgeMediaRoot, settings);

    const now = section({
      title: 'What a sweep would delete, right now',
      id: 'now',
      purpose: html`A sweep deletes her copies of files that came with channel posts, once they are past the
        limit below. A file goes only when its announcement can never be sent again, because the post is
        finished or was deleted in the channel, and it was posted before ${facts.cutoffIso}. An announcement
        that still has turns left keeps its file however old it is, because a later turn reads the file when
        it sends.`,
      scope: 'all',
      body: html`${statusTiles([
          statusTile(
            'Files a sweep would delete',
            String(facts.sweepable.rows),
            `${fmtBytes(facts.sweepable.bytes)}, past the limit, their announcements are over`,
          ),
          statusTile(
            'Files left behind without a record',
            String(facts.orphans.pastBound),
            facts.diskReadable
              ? `${fmtBytes(facts.orphans.pastBoundBytes)} past the limit, of ${String(facts.orphans.files)} such file${facts.orphans.files === 1 ? '' : 's'} on disk`
              : 'Not counted: this process has no folder for channel media, so the disk cannot be read here',
          ),
          statusTile(
            'Files kept in all',
            String(facts.stored.rows),
            `${fmtBytes(facts.stored.bytes)}; ${String(facts.sweptSoFar)} swept so far`,
          ),
          statusTile(
            'Last sweep',
            facts.lastSweepDay ?? 'Never',
            'The nightly pass runs once per local day, when the sweep is on',
          ),
        ])}
        <div class="cb mut">
          <p>
            A file is left behind without a record when a channel was cleared or a group forgotten: that
            took the record and not the file. A sweep deletes those by age as well.
          </p>
          <p>
            The limit ships at ${String(CHANNEL_BRIDGE_DEFAULTS.mediaRetentionDays)} days because the servers that
            pass a file on drop their own copy after about 48 hours; everything past that is a copy kept
            for your convenience, not for delivery. No public page can lose a picture to this sweep: a
            stream shows the archive's own cleaned copy, made when the post was first announced.
          </p>
        </div>`,
    });

    const limit = section({
      title: 'The limit',
      id: 'limit',
      purpose: 'Whether files are deleted at all, and after how many days. It ships switched off: nothing is deleted until you have read the numbers above.',
      scope: 'all',
      form: { action: '/bridge/retention/settings', csrf: v.csrf },
      rows: [
        row({
          label: 'Delete files past the limit, once a day',
          hint: 'On, a pass runs once per local day and deletes what the numbers above count. Off, nothing is ever deleted.',
          control: field.toggle('mediaRetentionEnabled', settings.mediaRetentionEnabled, {
            value: 'on',
            def: CHANNEL_BRIDGE_DEFAULTS.mediaRetentionEnabled,
          }),
        }),
        row({
          label: 'A finished announcement keeps its file for',
          hint: `Counted from the day of the post. Between ${String(MEDIA_RETENTION_MIN_DAYS)} and ${String(MEDIA_RETENTION_MAX_DAYS)} days.`,
          control: field.number('mediaRetentionDays', settings.mediaRetentionDays, {
            min: MEDIA_RETENTION_MIN_DAYS,
            max: MEDIA_RETENTION_MAX_DAYS,
            unit: 'days',
            def: CHANNEL_BRIDGE_DEFAULTS.mediaRetentionDays,
          }),
        }),
      ],
    });

    const total = facts.sweepable.rows + facts.orphans.pastBound;
    const sweep = section({
      title: 'Sweep now',
      id: 'sweep',
      purpose: 'Does at once what the nightly pass does, and counts as today\'s pass.',
      scope: 'all',
      rows: [
        row({
          label: 'Sweep now',
          id: 'sweep-now',
          hint: `Deletes ${String(facts.sweepable.rows)} file${facts.sweepable.rows === 1 ? '' : 's'} and ${String(facts.orphans.pastBound)} left behind without a record. ${facts.lastSweepDay ? `Last sweep: ${facts.lastSweepDay}.` : 'Not swept yet.'}`,
          ...(settings.mediaRetentionEnabled
            ? {
                control: actionForm({
                  action: '/bridge/retention/sweep',
                  csrf: v.csrf,
                  label: 'Sweep now',
                  tone: 'danger',
                  confirm: {
                    ask: `Delete ${String(total)} file${total === 1 ? '' : 's'} now? A deleted file cannot be brought back.`,
                    yes: total === 1 ? 'Yes, delete it' : 'Yes, delete them',
                    done: 'Deleted',
                  },
                }),
              }
            : {
                blocked:
                  'The sweep is off, which is how it ships. Nothing is deleted until you have read the numbers above and switched it on under "The limit".',
              }),
        }),
      ],
    });

    reply.type('text/html');
    return page({
      title: 'Retention',
      active: 'publishing:retention',
      csrfToken: v.csrf,
      botSwitcher: { ...v.selection, returnTo: RETENTION, scope: 'shared' },
      body: html`${pageHead('publishing:retention', { tab: 'bridge-media' })}${said(req.query)}${now}${limit}${sweep}`,
    });
  });

  /* ── actions ────────────────────────────────────────────────────────────── */

  /** Back to the page the step was taken on, on the same bot, with what happened. */
  const to = (path: string, bot: string | number | null, extra: string): string => {
    const which = bot === null || bot === '' ? '' : `bot=${encodeURIComponent(String(bot))}&`;
    return `${path}?${which}${extra}`;
  };
  /** Back to a channel, opened where one of its groups is set. */
  const toRoute = (m: BridgeMapping, extra: string): string =>
    `${to(CHANNELS, m.botProfileId, `open=${String(m.sourceGroupId)}&${extra}`)}#${channelRowId(m.sourceGroupId)}`;
  const back = (path: string, req: { body?: unknown }, extra: string): string =>
    to(path, bodyString(req.body, 'botProfileId'), extra);

  /**
   * What a failed runtime action tells the operator (CCB-S5-018, D-171).
   *
   * ── WHY THIS EXISTS RATHER THAN A CATCH BLOCK PER ROUTE ─────────────────────
   *
   * Both of this page's runtime actions shipped catching `err.message`, which for the
   * SDK's `ChatAPIError` is the literal string "Chat command error (see chatError
   * property)" - the detail is on `.chatError` and the message is a pointer to it. So
   * Join and Refresh rendered the SAME sentence for ANY core failure, and because
   * neither route logged, the journal held nothing to compare it against. The operator
   * reported it as an error with no error in it, for the third time.
   *
   * `describeChatError` was written for exactly this in CCB-S5-018 and was wired into
   * the runtime layer only: it had TWO call sites in the whole tree, `core.ts` and
   * `index.ts`, and NONE in the console - which is the surface an operator actually
   * reads. That is the D-105 shape again: the describer existed, the rule held, and the
   * newest source tree did not inherit it.
   *
   * THREE SURFACES, one story, because each answers a different question:
   *   - the LOG carries the whole payload, with the bot named, for `journalctl`;
   *   - `status.error` puts it on the dashboard, per CCB-S3-023: this is the plugin
   *     path and a failed Join or Refresh loses a capability the operator asked for;
   *   - `noteBridgeError` fills this page's own "Last error" card, which said
   *     "none this process" through both failures.
   *
   * The BANNER says it in words, or names the number it stands under in the log (CCB-S6-040).
   */
  const reportActionFailure = (where: string, botProfileId: number | null, err: unknown): string => {
    const detail = describeChatError(err);
    const number = logFailure(`bridge console, bot ${String(botProfileId)}: ${where}`, err);
    status.error(`Channel bridge: ${where} failed: ${detail}`);
    noteBridgeError(`console:${where}`, err);
    // A server that did not answer is a thing a person can understand and act on (CCB-S6-028).
    const plain = plainServerError(err);
    if (plain !== null) return plain;
    return isOurSentence(err) ? err.message : failureLine(number);
  };

  const joinHooks = (botProfileId: number, prepared?: (groupId: number, link: HeldLink) => Promise<void>): JoinHooks => ({
    onFailed: (err) => reportActionFailure('joining a channel', botProfileId, err),
    // Before anything is sent: a join can be through before the page has its answer.
    onPrepared: async ({ groupId, replaced, link }) => {
      // Its groups go on under the new number, and its row stays one row.
      if (replaced !== null) await renumberBridgeChannel(db, botProfileId, replaced, groupId);
      await prepared?.(groupId, link);
    },
  });

  /**
   * Where a press on Join or Connect again leads: to the channel's row, opened. The row says
   * "Connecting" until the bot is in the channel, and no page calls it done before (CCB-S6-046).
   */
  const afterJoin = async (
    req: FastifyRequest,
    botProfileId: number,
    result: ChannelJoinResult,
  ): Promise<string> => {
    await writeAudit(db, req.session?.username ?? 'unknown', 'bridge.connect', `bot:${String(botProfileId)}`, {
      started: result.started,
    });
    const at = result.groupId === null ? '' : `open=${String(result.groupId)}`;
    const said = result.note === null ? '' : `${at ? '&' : ''}notice=${encodeURIComponent(result.note)}`;
    return back(CHANNELS, req, `${at}${said}`) + (result.groupId === null ? '' : `#${channelRowId(result.groupId)}`);
  };

  app.post<{ Body: Record<string, unknown> }>('/bridge/channel/connect', async (req, reply) => {
    const botProfileId = bodyInt(req.body, 'botProfileId');
    const groupId = bodyInt(req.body, 'groupId');
    if (botProfileId === null || groupId === null) {
      return reply.redirect(`${CHANNELS}?error=${encodeURIComponent('No channel was named, so nothing was done.')}`);
    }
    try {
      const result = await connectChannelAgain(botProfileId, groupId, joinHooks(botProfileId));
      return reply.redirect(await afterJoin(req, botProfileId, result));
    } catch (err) {
      const message = err instanceof NotAChannelLinkError ? err.message : reportActionFailure('joining a channel', botProfileId, err);
      return reply.redirect(
        `${back(CHANNELS, req, `open=${String(groupId)}&error=${encodeURIComponent(message)}`)}#${channelRowId(groupId)}`,
      );
    }
  });

  /**
   * Removes a channel for one bot, whatever its state: the bot leaves, the core forgets it, the
   * pairings end, and nothing of it stays in the picker, the streams or the warnings. Its posts stay
   * in the archive; whether visitors go on reading them is asked.
   */
  app.post<{ Body: Record<string, unknown> }>('/bridge/channel/remove', async (req, reply) => {
    const botProfileId = bodyInt(req.body, 'botProfileId');
    const groupId = bodyInt(req.body, 'groupId');
    const refuse = (why: string): string => back(CHANNELS, req, `error=${encodeURIComponent(why)}`);
    if (botProfileId === null || groupId === null || bodyString(req.body, 'confirmed') !== 'yes') {
      return reply.redirect(refuse('Nothing was removed: the question before it was not answered.'));
    }
    const announcementsShown = ctx.archive.get().categories.bridge;
    const found = (await channelRowsOf(db, botProfileId, true, announcementsShown)).find((r) =>
      r.choice.holders.some((h) => h.groupId === groupId),
    );
    if (!found) return reply.redirect(refuse('That channel is no longer on the list, so nothing was removed.'));
    const { name, key, holders } = found.choice;
    const groupIds = holders.map((h) => h.groupId);
    const actor = req.session?.username ?? 'unknown';
    const fromStreams = bodyString(req.body, 'fromStreams') === 'on';
    try {
      const linkKey = (await heldLinks(botProfileId, groupIds)).map(linkKeyOf).find((k) => k !== null) ?? null;
      const left = await removeBotFromChannel(botProfileId, groupIds);
      for (const record of left) {
        await recordMembershipChange(db, {
          botProfileId,
          simplexUserId: 0,
          groupId: record.groupId,
          groupName: record.displayName,
          change: 'left',
          how: 'console',
          channel: true,
        });
      }
      const done = await forgetChannel(db, {
        botProfileId,
        key,
        linkKey,
        groupIds,
        heldByAnother: found.heldByAnother,
        fromStreams,
        announcementsShown,
        actor,
      });
      await writeAudit(db, actor, 'bridge.channel.remove', `channel:${key}`, {
        botProfileId,
        channelName: name,
        left: left.length > 0,
        fromStreams,
        groups: done.pairings,
        streams: done.streams,
      });
      const kept =
        done.kept.length > 0
          ? ` In ${done.kept.join(', ')} it stays ticked and shows nothing: without any tick that stream would show the announcements of every public channel.`
          : '';
      return reply.redirect(back(CHANNELS, req, `notice=${encodeURIComponent(`"${name}" was removed.${kept}`)}`));
    } catch (err) {
      const message = reportActionFailure('removing a channel', botProfileId, err);
      return reply.redirect(
        `${back(CHANNELS, req, `open=${String(groupId)}&error=${encodeURIComponent(message)}`)}#${channelRowId(groupId)}`,
      );
    }
  });

  /** How a channel is known that has no record on the list: by its long link, by its short one, or by both. */
  const identityOf = (l: { full: string | null; short: string | null }, pasted = ''): ChannelIdentity => ({
    key: channelKeyFor(l.full ?? l.short ?? pasted, 0, 0),
    linkKey: linkKeyOf(l.short) ?? linkKeyOf(pasted),
  });

  /** Why a group cannot take a channel's posts, or null. */
  const cannotTake = async (botProfileId: number, sourceGroupId: number | null, destGroupId: number): Promise<string | null> => {
    const { rooms } = captureRoomState();
    const gone = refuseLeftGroup(rooms, botProfileId, destGroupId);
    if (gone !== null) return gone;
    const known = channelGroupIds(rooms, await listBridgeChannels(db, botProfileId));
    if (sourceGroupId === null) return known.has(destGroupId) ? refusalText({ reason: 'dest-is-channel' }) : null;
    known.add(sourceGroupId);
    const others = (await listBridgeMappings(db, botProfileId)).filter((m) => m.sourceGroupId !== sourceGroupId || m.destGroupId !== destGroupId);
    const refusal = refuseMapping({ botProfileId, sourceGroupId, destGroupId }, others, (g) => known.has(g));
    return refusal === null ? null : refusalText(refusal);
  };

  /**
   * Joins a channel and writes down where its posts go: into the chosen groups, as soon as the bot is
   * in it. A group it went into before gets its rhythm back.
   */
  app.post<{ Body: Record<string, unknown> }>('/bridge/add', async (req, reply) => {
    const refuse = (why: string): unknown =>
      byScript(req) ? { refused: why } : reply.redirect(back(CHANNELS, req, `add=1&error=${encodeURIComponent(why)}`));
    const botProfileId = bodyInt(req.body, 'botProfileId');
    if (botProfileId === null) return refuse('Choose a bot in the top bar first.');
    const link = bodyString(req.body, 'link').trim();
    const wrong = linkRefusal(link);
    if (wrong !== null) return refuse(link === '' ? 'A link is needed.' : wrong);
    const into = req.body['into'];
    const chosen = new Set((Array.isArray(into) ? into : [into]).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0));
    for (const dest of chosen) {
      const why = await cannotTake(botProfileId, null, dest);
      if (why !== null) return refuse(why);
    }
    try {
      const result = await connectBotToChannel(
        botProfileId,
        link,
        joinHooks(botProfileId, async (groupId, held) => {
          const identity = identityOf({ full: held.connFullLink, short: held.connShortLink ?? null }, link);
          const known = [
            ...(await listBridgeMappings(db, botProfileId)).filter((m) => m.sourceGroupId === groupId),
            ...(await keptRoutes(db, botProfileId, identity)),
          ];
          const dests = new Set([...chosen, ...known.map((r) => r.destGroupId)]);
          await keepRoutes(
            db,
            botProfileId,
            identity,
            [...dests].map((destGroupId) => {
              const r = known.find((x) => x.destGroupId === destGroupId) ?? NEW_PAIRING;
              return {
                destGroupId,
                enabled: chosen.has(destGroupId),
                sourceGroupId: groupId,
                intervalMinutes: r.intervalMinutes,
                messageCount: r.messageCount,
                maxAgeHours: r.maxAgeHours,
                maxRepeats: r.maxRepeats,
              };
            }),
          );
        }),
      );
      const next = await afterJoin(req, botProfileId, result);
      return byScript(req) ? { to: next, groupId: result.groupId, started: result.started, refused: result.note } : reply.redirect(next);
    } catch (err) {
      return refuse(err instanceof NotAChannelLinkError ? err.message : reportActionFailure('joining a channel', botProfileId, err));
    }
  });

  /**
   * The switch between a channel and a group. On makes the channel go there, or goes on with what was
   * set before; off keeps the rhythm and the record. Posts from before are never sent unasked: where
   * there are any, the first press is answered with their number, and the second one says what to do.
   */
  app.post<{ Body: Record<string, unknown> }>('/bridge/switch', async (req, reply) => {
    const botProfileId = bodyInt(req.body, 'botProfileId');
    const sourceGroupId = bodyInt(req.body, 'sourceGroupId');
    const destGroupId = bodyInt(req.body, 'destGroupId');
    if (botProfileId === null || sourceGroupId === null || destGroupId === null) {
      return reply.redirect(back(CHANNELS, req, `error=${encodeURIComponent('A channel and a group are both needed. Nothing was changed.')}`));
    }
    const at = `#${channelRowId(sourceGroupId)}-into-${String(destGroupId)}`;
    const refuse = (why: string) => reply.redirect(`${back(CHANNELS, req, `error=${encodeURIComponent(why)}`)}${at}`);
    const done = () => reply.redirect(`${back(CHANNELS, req, 'saved=1')}${at}`);
    const on = bodyString(req.body, 'on') === 'on';
    const actor = req.session?.username ?? 'unknown';

    const listed = (await listBridgeChannels(db, botProfileId)).some((c) => c.sourceGroupId === sourceGroupId);
    const isChannel = channelGroupIds(captureRoomState().rooms, []).has(sourceGroupId);
    if (!listed && !isChannel) return refuse('That channel is no longer on the list, so nothing was changed.');
    const existing = (await listBridgeMappings(db, botProfileId)).find((m) => m.sourceGroupId === sourceGroupId && m.destGroupId === destGroupId);
    if (on) {
      const why = await cannotTake(botProfileId, sourceGroupId, destGroupId);
      if (why !== null) return refuse(why);
    }
    const note = (id: number, created: boolean) =>
      created
        ? writeAudit(db, actor, 'bridge.mapping.create', `mapping:${String(id)}`, { botProfileId, sourceGroupId, destGroupId })
        : writeAudit(db, actor, 'bridge.mapping.toggle', `mapping:${String(id)}`, { enabled: on });

    if (!listed) {
      // It is still being joined, or never got through: where it goes is kept until the bot is in it.
      await setWaitingRoute(db, { botProfileId, sourceGroupId, destGroupId, enabled: on, ...NEW_PAIRING });
      await writeAudit(db, actor, 'bridge.mapping.toggle', `group:${String(destGroupId)}`, { enabled: on, sourceGroupId });
      return done();
    }
    if ((existing?.enabled ?? false) === on) return done();
    if (!on && existing) {
      await setBridgeMappingEnabled(db, existing.id, false);
      await note(existing.id, false);
      return done();
    }

    const route: BridgeMapping = existing ?? {
      ...NEW_PAIRING,
      id: 0,
      botProfileId,
      sourceGroupId,
      destGroupId,
      enabled: false,
      lastSentAt: null,
      createdAt: new Date(),
      startsAfter: null,
    };
    const older = await olderPosts(db, route);
    const choice = bodyString(req.body, 'older');
    if (older.length > 0 && choice !== 'bring' && choice !== 'leave') {
      const group = (await groupsOf(db, botProfileId)).current.find((g) => g.groupId === destGroupId)?.name ?? `group ${String(destGroupId)}`;
      const ask = olderQuestion(older.length, group);
      if (byScript(req)) return reply.send({ ask });
      reply.type('text/html');
      return page({
        title: 'Posts from before',
        active: 'abilities:channel-bridge',
        csrfToken: req.session?.csrfToken ?? '',
        body: html`${pageHead('abilities:channel-bridge', { title: ask.words, purpose: 'Nothing was switched on yet.', back: { href: CHANNELS, label: 'Channel Bridge' } })}
          <form method="post" action="/bridge/switch" class="sa" data-plain>
            <input type="hidden" name="_csrf" value="${req.session?.csrfToken ?? ''}" />
            ${Object.entries({ botProfileId, sourceGroupId, destGroupId, on: 'on' }).map(([name, value]) => html`<input type="hidden" name="${name}" value="${String(value)}" />`)}
            <button type="submit" class="bt b1" name="older" value="bring">${ask.bring}</button>
            <button type="submit" class="bt b2" name="older" value="leave">${ask.leave}</button>
            <a class="bt b2" href="${CHANNELS}">${ask.keep}</a>
          </form>`,
      });
    }
    const until = older.length > 0 && choice === 'leave' ? new Date(Math.max(...older.map((p) => p.postedAt.getTime()))) : null;
    if (existing) {
      if (until !== null) await leaveOutUntil(db, existing.id, until);
      await setBridgeMappingEnabled(db, existing.id, true);
      if (until !== null) await settleLeftOut(db, existing.id);
      await note(existing.id, false);
    } else {
      const id = await insertBridgeMapping(db, { botProfileId, sourceGroupId, destGroupId, ...NEW_PAIRING, startsAfter: until });
      if (until !== null) await settleLeftOut(db, id);
      await note(id, true);
    }
    return done();
  });

  app.post<{ Body: Record<string, unknown> }>('/bridge/connect', async (req, reply) => {
    const botProfileId = bodyInt(req.body, 'botProfileId');
    const link = bodyString(req.body, 'link');
    if (botProfileId === null) return reply.redirect(`${CHANNELS}?error=${encodeURIComponent('Choose a bot in the top bar first.')}`);
    try {
      const result = await connectBotToChannel(botProfileId, link, joinHooks(botProfileId));
      return reply.redirect(await afterJoin(req, botProfileId, result));
    } catch (err) {
      // A group link is not a fault, it is a question. Reported as a refusal the operator
      // can act on rather than as an error, and NOT escalated to the dashboard: nothing is
      // wrong with the deployment, somebody pasted the wrong thing.
      // The link is NOT carried back. It named a real room, and a query string is the one
      // place it would be written to the access log and to browser history.
      if (err instanceof NotAChannelLinkError) {
        return reply.redirect(back(CHANNELS, req, `groupLink=${encodeURIComponent(err.message)}`));
      }
      const message = reportActionFailure('joining a channel', botProfileId, err);
      return reply.redirect(back(CHANNELS, req, `error=${encodeURIComponent(message)}`));
    }
  });

  /**
   * The stream switch, operated from the page that describes it (CCB-S5-050, D-235).
   *
   * Writes the SAME `categories.bridge` the Archiving page writes, read back through the
   * same service, so the two pages cannot disagree: it is one setting with two doors, not a
   * second setting that would have to be kept in step. Everything else on the archive
   * settings object is carried through untouched, because a partial save here would silently
   * reset the categories this page does not show.
   */
  app.post<{ Body: Record<string, unknown> }>('/bridge/in-stream', async (req, reply) => {
    const current = ctx.archive.get();
    const on = bodyString(req.body, 'value') === 'on';
    await ctx.archive.save(
      { ...current, categories: { ...current.categories, bridge: on } },
      req.session?.username ?? 'unknown',
    );
    return reply.redirect(back(ANNOUNCEMENTS, req, 'saved=1'));
  });

  app.post<{ Body: Record<string, unknown> }>('/bridge/channels/refresh', async (req, reply) => {
    const botProfileId = bodyInt(req.body, 'botProfileId');
    if (botProfileId === null) return reply.redirect(`${CHANNELS}?error=${encodeURIComponent('Choose a bot in the top bar first.')}`);
    try {
      const discovered = await discoverBotChannels(botProfileId);
      await refreshRoomsNow();
      for (const ch of discovered) {
        await upsertBridgeChannel(db, {
          botProfileId,
          sourceGroupId: ch.sourceGroupId,
          channelName: ch.channelName,
          link: ch.link,
        });
      }
      return reply.redirect(back(DIAGNOSTICS, req, `notice=${encodeURIComponent('The list of channels is up to date.')}`));
    } catch (err) {
      const message = reportActionFailure('refreshing channels from the core', botProfileId, err);
      return reply.redirect(back(DIAGNOSTICS, req, `error=${encodeURIComponent(message)}`));
    }
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/bridge/mappings/:id/cadence',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const mapping = await getBridgeMapping(db, id);
      if (mapping === null) return reply.redirect(`${CHANNELS}?error=${encodeURIComponent('That channel no longer goes into that group.')}`);
      const { intervalMinutes, messageCount } = rhythmOf(req.body);
      if (intervalMinutes === null && messageCount === null) {
        return reply.redirect(
          toRoute(
            mapping,
            `error=${encodeURIComponent('One of the two must stay set: a number of minutes or a number of messages.')}`,
          ),
        );
      }
      await updateBridgeMappingCadence(db, id, {
        intervalMinutes,
        messageCount,
        maxAgeHours: bodyInt(req.body, 'maxAgeHours') ?? mapping.maxAgeHours,
        maxRepeats: bodyInt(req.body, 'maxRepeats') ?? mapping.maxRepeats,
      });
      await writeAudit(db, req.session?.username ?? 'unknown', 'bridge.mapping.cadence', `mapping:${String(id)}`, {
        intervalMinutes,
        messageCount,
      });
      return reply.redirect(toRoute(mapping, 'saved=1'));
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/bridge/mappings/:id/delete',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const mapping = await getBridgeMapping(db, id);
      if (mapping === null) return reply.redirect(`${CHANNELS}?error=${encodeURIComponent('That channel no longer goes into that group.')}`);
      if (!wasAsked(req.body)) {
        return reply.redirect(toRoute(mapping, `error=${encodeURIComponent('Nothing was removed: the question before it was not answered.')}`));
      }
      await deleteBridgeMapping(db, id);
      await writeAudit(db, req.session?.username ?? 'unknown', 'bridge.mapping.delete', `mapping:${String(id)}`, {});
      return reply.redirect(toRoute(mapping, 'saved=1'));
    },
  );

  /** "Bring it now": one waiting post (`postId`), or everything that waits for this pairing. */
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/bridge/mappings/:id/now',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const postId = bodyInt(req.body, 'postId');
      const mapping = await getBridgeMapping(db, id);
      if (mapping === null) return reply.redirect(`${CHANNELS}?error=${encodeURIComponent('That channel no longer goes into that group.')}`);
      const refused = (why: string) => reply.redirect(toRoute(mapping, `error=${encodeURIComponent(why)}`));
      const gone = refuseLeftGroup(captureRoomState().rooms, mapping.botProfileId, mapping.destGroupId);
      if (gone !== null) return refused('The bot is not in that group any more, so nothing can be brought there.');
      const deps = bridgeJobDeps();
      if (deps === null) return refused('She is not running, so nothing can be sent now.');
      try {
        await bringNow(deps, id, postId);
      } catch (err) {
        return refused(err instanceof NothingBroughtError ? err.message : reportActionFailure('bringing a post now', mapping.botProfileId, err));
      }
      await writeAudit(db, req.session?.username ?? 'unknown', 'bridge.mapping.now', `mapping:${String(id)}`, postId === null ? {} : { postId });
      return reply.redirect(toRoute(mapping, `notice=${encodeURIComponent('Brought. It is in the group now.')}`));
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/bridge/posts/:id/dismiss',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const done = await dismissBridgePost(db, id);
      const post = await getBridgePost(db, id);
      await writeAudit(db, req.session?.username ?? 'unknown', 'bridge.post.dismiss', `post:${String(id)}`, { done });
      return reply.redirect(post === null ? CHANNELS : `${to(CHANNELS, post.botProfileId, `open=${String(post.sourceGroupId)}&saved=1`)}#${channelRowId(post.sourceGroupId)}`);
    },
  );

  /**
   * The two publication switches (CCB-S5-043, D-215).
   *
   * Keyed on `channelKey`, which is a value the page rendered from the database rather than
   * anything a visitor can reach, and the write REFUSES an unknown key rather than creating
   * a row: a POST that invented a publication row would be a publication path with nobody's
   * decision behind it. A refusal is reported, because a successful-looking action followed
   * by nothing changing is the pair D-205 is about.
   */
  const applyPublication = async (
    body: unknown,
    actor: string,
    field: 'publish' | 'anonymise' | 'openLink',
  ): Promise<string> => {
    const channelKey = bodyString(body, 'channelKey');
    const on = bodyString(body, field) === 'on';
    if (channelKey === '') return `error=${encodeURIComponent('No channel was named.')}`;
    const updated = await setChannelPublication(db, channelKey, { [field]: on }, actor);
    if (updated === null) {
      return `error=${encodeURIComponent(
        'That channel is not known here, so nothing was changed. Load the page again.',
      )}`;
    }
    await writeAudit(db, actor, `bridge.publication.${field}`, `channel:${channelKey}`, {
      [field]: on,
      channelName: updated.channelName,
    });
    return 'saved=1';
  };

  app.post<{ Body: Record<string, unknown> }>('/bridge/publication/publish', async (req, reply) => {
    const actor = req.session?.username ?? 'unknown';
    return reply.redirect(back(ANNOUNCEMENTS, req, await applyPublication(req.body, actor, 'publish')));
  });

  app.post<{ Body: Record<string, unknown> }>('/bridge/publication/open', async (req, reply) => {
    const actor = req.session?.username ?? 'unknown';
    return reply.redirect(back(ANNOUNCEMENTS, req, await applyPublication(req.body, actor, 'openLink')));
  });

  app.post<{ Body: Record<string, unknown> }>(
    '/bridge/publication/anonymise',
    async (req, reply) => {
      const actor = req.session?.username ?? 'unknown';
      return reply.redirect(back(ANNOUNCEMENTS, req, await applyPublication(req.body, actor, 'anonymise')));
    },
  );

  app.post<{ Body: Record<string, unknown> }>('/bridge/settings', async (req, reply) => {
    await plugins.saveChannelBridge(
      { maxFileBytes: bodyString(req.body, 'maxFileBytes') },
      req.session?.username ?? 'unknown',
    );
    return reply.redirect(`${DIAGNOSTICS}?saved=1`);
  });

  app.post<{ Body: Record<string, unknown> }>('/bridge/retention/settings', async (req, reply) => {
    await plugins.saveChannelBridge(
      {
        // The checkbox's absence IS the off, stated explicitly rather than left to a
        // spread keeping the old value (CCB-S5-064).
        mediaRetentionEnabled: 'mediaRetentionEnabled' in (req.body ?? {}),
        mediaRetentionDays: bodyString(req.body, 'mediaRetentionDays'),
      },
      req.session?.username ?? 'unknown',
    );
    return reply.redirect(`${RETENTION}?saved=1`);
  });

  app.post<{ Body: Record<string, unknown> }>('/bridge/retention/sweep', async (req, reply) => {
    const s = plugins.channelBridgeSettings();
    if (!s.mediaRetentionEnabled) {
      // The refusal states the reason; the page renders no sweep button while off, so
      // reaching this is a stale tab, not a broken control (D-201's trap, named).
      return reply.redirect(
        `${RETENTION}?error=` +
          encodeURIComponent('The sweep is off. Switch it on under "The limit", then sweep.'),
      );
    }
    if (typeof ctx.cfg.bridgeMediaRoot !== 'string' || ctx.cfg.bridgeMediaRoot === '') {
      return reply.redirect(
        `${RETENTION}?error=` +
          encodeURIComponent('This process has no folder for channel media, so there is nothing to sweep.'),
      );
    }
    const now = new Date();
    const report = await sweepBridgeMedia({
      db,
      root: ctx.cfg.bridgeMediaRoot,
      now,
      days: s.mediaRetentionDays,
    });
    // A manual sweep counts as today's sweep, so the nightly pass does not repeat it.
    await setSetting(db, BRIDGE_RETENTION_MARKER_KEY, localDay(now));
    const note =
      `Swept ${String(report.sweptRows)} file(s) and ${String(report.sweptOrphans)} left behind without a record, ` +
      `freeing ${fmtBytes(report.bytesFreed)}` +
      (report.failures > 0 ? `; ${String(report.failures)} failure(s), see the log.` : '.');
    return reply.redirect(`${RETENTION}?notice=${encodeURIComponent(note)}`);
  });
}
