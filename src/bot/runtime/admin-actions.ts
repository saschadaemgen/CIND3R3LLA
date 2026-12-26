/**
 * The admin console's hand on the running runtime (CCB-S4-022, D-126).
 *
 * ── WHY A LATE-BOUND HANDLE AND NOT A CONSTRUCTOR ARGUMENT ──────────────────
 *
 * The admin server is built before the bot starts: `runApp` calls
 * `startAdminServer` and only then `startCaptureWorker`, deliberately, so the console
 * is up and can SHOW a failure when the bot fails to start. So there is no runtime to
 * pass into `ViewContext` at the moment the views are registered, and threading a
 * "maybe later" getter through `ServerDeps`, `ViewContext` and every harness that
 * builds a server would change five files to express "not yet".
 *
 * `core-delete.ts` faced exactly this and solved it exactly this way (CCB-S3-027), for
 * the same reason: a queue job that erases from the core runs on its own timer with no
 * relation to the bot's boot. This module follows that precedent rather than inventing
 * a second one.
 *
 * ── WHAT THE WEB LAYER GETS, AND WHAT IT DOES NOT ───────────────────────────
 *
 * It gets operations returning plain data. It does NOT get the `ChatApi`. That is not
 * tidiness: `verify:adapter-seam` forbids the SDK outside `src/bot/`, and a console
 * that held a chat handle would be one careless import away from issuing commands with
 * no scheduler and no readiness check, from an HTTP request handler.
 *
 * ── AN EXPLICIT USER ID IS NOT AN EXEMPTION (corrected, CCB-S5-018, D-171) ──
 *
 * This paragraph used to say that `apiCreateUserAddress` and `apiGetUserAddress` take a
 * `userId` and that "commands that carry one cannot execute as the wrong profile". That is
 * false, and production proved it elsewhere: the core CHECKS the explicit id against the
 * active user and refuses with `differentActiveUser` when they differ. An explicit id makes
 * a command REFUSABLE, not unmisroutable.
 *
 * The code here was always right, because every one of these goes through the scheduler
 * anyway. The reasoning was wrong, and reasoning is what propagates: the same sentence in
 * `core.ts` is why `apiListGroups` was called bare at three sites and why a second bot's
 * groups could not be read at all.
 */

import { util } from 'simplex-chat';
import type { T } from '@simplex-chat/types';
import { log } from '../../log.js';
import type { Queryable } from '../../db/pool.js';
import { applyProfileUpdate, type HostedBot, type RuntimeHost } from './host.js';
import { describeChatError } from './chat-error.js';
import { membershipIsCurrent, refreshRoomsNow } from '../../capture/room-service.js';
import { flushAvatarToGroups } from '../avatar.js';

/** The live runtime, when one is running. Absent in harnesses and scripts. */
let handle: RuntimeHost | null = null;

export function setRuntimeAdminHandle(h: RuntimeHost | null): void {
  handle = h;
}

/**
 * The owners and admins of the groups she is in, one of whom the operator says is him
 * (CCB-S6-023). Empty when no runtime is running.
 */
export async function listOperatorCandidates(): Promise<
  {
    botProfileId: number;
    groupId: number;
    groupMemberId: number;
    contactId?: number;
    name: string;
  }[]
> {
  const host = handle;
  if (!host) return [];
  const found = [];
  for (const bot of host.bots) {
    for (const g of await host.runtime.listGroups(bot.simplexUserId)) {
      if (!membershipIsCurrent(g.membership?.memberStatus)) continue;
      for (const m of await host.runtime.listMembers(bot.simplexUserId, g.groupId)) {
        const role = String(m.memberRole);
        if (role !== 'owner' && role !== 'admin') continue;
        found.push({
          botProfileId: bot.config.botProfileId,
          groupId: g.groupId,
          groupMemberId: m.groupMemberId,
          ...(m.memberContactId !== undefined ? { contactId: m.memberContactId } : {}),
          name: `${m.memberProfile.displayName} (${m.memberRole} of ${g.localDisplayName}, via ${bot.config.displayName})`,
        });
      }
    }
  }
  return found;
}

/** Whether a runtime action can be attempted at all right now. */
export function runtimeAdminAvailable(): boolean {
  return handle !== null;
}

export class RuntimeActionUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuntimeActionUnavailableError';
  }
}

/** Who the runtime is hosting, for a console that must not act on the wrong identity. */
export interface HostedIdentity {
  /** Added CCB-S5-054: the retention page acts per hosted profile and needs the handle. */
  botProfileId: number;
  simplexUserId: number;
  displayName: string;
  /** `ready` means the core has settled; anything else means it has not (D-125). */
  state: string;
}

/**
 * Who the runtime is hosting.
 *
 * Takes a bot profile id since CCB-S5-001: every enabled bot is hosted, so "the hosted
 * identity" is not a single answer any more and a console page that acts on the wrong one
 * would create an address for, or accept a contact as, a bot the operator was not looking
 * at. With no id it answers for the primary, which is the console's default selection.
 */
export function hostedIdentity(botProfileId: number | undefined): HostedIdentity | null {
  if (handle === null || botProfileId === undefined) return null;
  // No fallback to the primary since CCB-S5-019. It read "the primary is the console's
  // default selection", which the sidebar switcher replaced, and its only caller already
  // passes the selected bot's id. With no bot named the honest answer is "no identity",
  // not "some identity".
  const bot = pick(handle, botProfileId);
  if (bot === undefined) return null;
  return {
    botProfileId: bot.config.botProfileId,
    simplexUserId: bot.simplexUserId,
    displayName: bot.config.displayName,
    state: handle.runtime.state,
  };
}

/** Every hosted bot, so a console page can show which identities exist. */
export function hostedIdentities(): HostedIdentity[] {
  if (handle === null) return [];
  const state = handle.runtime.state;
  return handle.bots.map((b) => ({
    botProfileId: b.config.botProfileId,
    simplexUserId: b.simplexUserId,
    displayName: b.config.displayName,
    state,
  }));
}

/** The shared chat handle. Every use of it here is inside a scheduled critical section. */
function chatOf(): RuntimeHost['chat'] {
  if (handle === null) throw new RuntimeActionUnavailableError('The SimpleX runtime is not running.');
  return handle.chat;
}

/**
 * The hosted bot with this id, or undefined.
 *
 * ── WHY THE ID IS REQUIRED (CCB-S5-007) ──────────────────────────────────────
 *
 * It used to be optional and fall back to the primary bot, which is how the onboarding
 * console came to run all four of its steps as the primary whatever bot the operator
 * thought he was configuring. The database write was per bot and the SimpleX call was not:
 * accepting a contact for bot B recorded it against B and accepted it as A.
 *
 * A default was the wrong shape for a question with real side effects on a real profile.
 * Required, so a caller that does not name a bot does not compile, which is a stronger
 * guarantee than any runtime check and one nobody can forget to write.
 */
function pick(host: RuntimeHost, botProfileId: number): HostedBot | undefined {
  return host.bots.find((b) => b.config.botProfileId === botProfileId);
}

/**
 * The running bot, or a refusal explaining why there is none. One place, because every
 * onboarding step needs the same three answers and each of them is a different sentence
 * the operator can act on.
 */
function requireReadyBot(
  what: string,
  botProfileId: number,
): { host: RuntimeHost; bot: HostedBot; simplexUserId: number; displayName: string } {
  const host = handle;
  if (host === null) {
    throw new RuntimeActionUnavailableError(
      `The SimpleX runtime is not running, so ${what} yet. Start the bot and try again.`,
    );
  }
  const bot = pick(host, botProfileId);
  if (bot === undefined) {
    // Named rather than falling back to the primary. Acting as a different bot than the
    // page the operator is looking at is exactly the confusion hosting several of them
    // introduces, and doing it silently would create an address on the wrong identity.
    throw new RuntimeActionUnavailableError(
      `Bot ${String(botProfileId)} is not currently hosted, so nothing can be done as it. ` +
        `Enable it and restart, or pick a bot that is running.`,
    );
  }
  if (host.runtime.state !== 'ready') {
    throw new RuntimeActionUnavailableError(
      `The SimpleX core is still starting up (${host.runtime.state}). It settles a few ` +
        `seconds after a restart; try again once the bot is live.`,
    );
  }
  // The HOST is returned too since CCB-S5-016: applying a face needs the runtime and the
  // chat handle, and re-reading the module-level `handle` afterwards would be a second
  // read of something this function has already proven non-null.
  return { host, bot, simplexUserId: bot.simplexUserId, displayName: bot.config.displayName };
}

export interface BotAddress {
  link: string;
  /** False when the address already existed and was read back rather than created. */
  created: boolean;
  simplexUserId: number;
  displayName: string;
}

/**
 * Create the bot's SimpleX contact address, or return the one it already has.
 *
 * IDEMPOTENT BY CONSTRUCTION, not by catching an error: it asks first. Pressing the
 * button twice must not produce a second address, and it must not produce a failure
 * either, because an operator who sees an error reasonably concludes the first press
 * did not work.
 */
export async function createOrShowBotAddress(botProfileId: number): Promise<BotAddress> {
  // Refused rather than queued while the core is still subscribing. Creating an address
  // is an interactive network command and the core settles about ten seconds after a
  // restart (D-125); holding an HTTP request open for that long would look like a hung
  // console, while saying so and letting the operator press again takes one sentence.
  const { bot, simplexUserId, displayName } = requireReadyBot(
    'no contact address can be created',
    botProfileId,
  );

  const existing = await bot.runScheduled('address:show', () =>
    chatOf().apiGetUserAddress(simplexUserId),
  );
  if (existing?.connLinkContact) {
    const link = util.contactAddressStr(existing.connLinkContact);
    log.info('runtime: contact address already existed, showing it', { simplexUserId });
    return { link, created: false, simplexUserId, displayName };
  }

  const created = await bot.runScheduled('address:create', () =>
    chatOf().apiCreateUserAddress(simplexUserId),
  );
  const link = util.contactAddressStr(created);
  if (!link) {
    // The state must not advance on this: an address the core did not really return is
    // exactly the stored-but-fake success the wizard has been showing for a season.
    throw new Error(
      'The SimpleX core accepted the create-address command but returned no link. ' +
        'The address was NOT created; nothing has been recorded.',
    );
  }
  log.info('runtime: contact address created', { simplexUserId });
  return { link, created: true, simplexUserId, displayName };
}

export interface AcceptedContact {
  contactId: number;
  contactName: string;
}

/**
 * Accept an incoming contact request, by the core's own request id (CCB-S4-023).
 *
 * ── WHY THIS ONE GENUINELY NEEDS THE SCHEDULER, WHERE THE ADDRESS STEP DID NOT ──
 *
 * `apiCreateUserAddress` and `apiGetUserAddress` take an explicit `userId`, so they
 * cannot execute as the wrong profile whatever the active user happens to be.
 * `apiAcceptContactRequest(contactReqId)` takes NO user id: it executes as whichever
 * profile is active, which is precisely the silent cross-profile execution D-085
 * measured. With one profile hosted and pinned there is nothing to misroute to today,
 * and the day a second profile exists this call would accept somebody else's contact
 * request with nothing raised. Going through the scheduler is what keeps that from
 * being a discovery.
 */
export async function acceptContactRequest(
  contactRequestId: number,
  botProfileId: number,
): Promise<AcceptedContact> {
  const { bot, simplexUserId } = requireReadyBot('this request cannot be accepted', botProfileId);
  const contact = await bot.runScheduled(`contact:accept:${contactRequestId}`, () =>
    chatOf().apiAcceptContactRequest(contactRequestId),
  );
  if (typeof contact?.contactId !== 'number') {
    // The SDK already throws when the core answers anything but acceptingContactRequest;
    // this covers the shape being right and the content being empty, because the caller
    // is about to record a connection on the strength of it.
    throw new Error(
      'The SimpleX core accepted the request but returned no contact. Nothing has been ' +
        'recorded; the request is still pending.',
    );
  }
  log.info('runtime: contact request accepted', {
    contactRequestId,
    contactId: contact.contactId,
    simplexUserId,
  });
  return {
    contactId: contact.contactId,
    contactName: contact.profile?.displayName ?? contact.localDisplayName ?? 'unknown',
  };
}

/**
 * Reject an incoming contact request.
 *
 * The SDK notes that the sender is NOT notified, which is worth knowing before pressing
 * it: from their side the invitation simply never completes.
 */
export async function rejectContactRequest(
  contactRequestId: number,
  botProfileId: number,
): Promise<void> {
  const { bot, simplexUserId } = requireReadyBot('this request cannot be rejected', botProfileId);
  await bot.runScheduled(`contact:reject:${contactRequestId}`, () =>
    chatOf().apiRejectContactRequest(contactRequestId),
  );
  log.info('runtime: contact request rejected', { contactRequestId, simplexUserId });
}

export interface JoinedGroup {
  groupId: number;
  groupName: string;
  /**
   * The role the core reports for the bot's OWN membership after joining.
   *
   * Not the role the invitation offered, and not the operator's expected role.
   * Verifying it against the expected one is step four; this is only what is true.
   */
  role: string;
}

/**
 * Join a group the bot has been invited to, by the core's own group id (CCB-S4-025).
 *
 * Through the scheduler, and for the same reason as the contact accept:
 * `apiJoinGroup(groupId)` takes NO user id, so it executes as whichever profile is
 * active. With one profile hosted and pinned there is nothing to misroute to today; with
 * two, this would join somebody else's group with nothing raised.
 */
export async function joinInvitedGroup(
  groupId: number,
  botProfileId: number,
): Promise<JoinedGroup> {
  const { bot, simplexUserId } = requireReadyBot('this group cannot be joined', botProfileId);
  const info = await bot.runScheduled(`group:join:${groupId}`, () =>
    chatOf().apiJoinGroup(groupId),
  );
  const role = info?.membership?.memberRole;
  if (typeof role !== 'string' || !role) {
    // The caller is about to record a membership on the strength of this. A join whose
    // answer carries no role tells us the bot is in the group and nothing about what it
    // can do there, which is the one thing step four needs from step three.
    throw new Error(
      'The SimpleX core accepted the join but reported no membership role. Nothing has ' +
        'been recorded; the invitation is still pending.',
    );
  }
  log.info('runtime: joined group', { groupId, role, simplexUserId });
  return {
    groupId: info.groupId,
    groupName: info.groupProfile?.displayName ?? info.localDisplayName ?? 'unknown group',
    role,
  };
}


/** What applying a face actually did, so the console reports rather than assumes. */
export interface AppliedFace {
  displayName: string;
  simplexUserId: number;
  /** False when the stored profile already matched. A success, not a no-op. */
  profileWritten: boolean;
  /** Groups the flush reached. Zero with `alreadyCurrent` means members already have it. */
  groupsFlushed: number;
  /** The image had already been flushed, so no group message was needed. */
  alreadyCurrent: boolean;
}

/**
 * Put a bot's face on its live SimpleX profile, now (CCB-S5-016, D-168).
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────────────
 *
 * Uploading an avatar wrote a row and told the operator to restart the bot, and the console
 * offered no way to restart anything: an instruction without a tool, which cost a live avatar
 * once already. Nothing here needed inventing. It is the boot path's two steps, called from
 * the console instead of from `startRuntimeHost`.
 *
 * ── WHY BOTH STEPS ──────────────────────────────────────────────────────────
 *
 * `apiUpdateProfile` reaches direct CONTACTS only. A group member sees a member-profile
 * update when the bot next sends a GROUP message, because the core piggybacks `XInfo` onto
 * it. Writing the profile without flushing changes nothing anybody can see, which is exactly
 * the half-measure being replaced.
 *
 * ── THE STALE SNAPSHOT, WHICH IS THE TRAP ───────────────────────────────────
 *
 * `bot.user` is the `T.User` the core reported AT BOOT. `flushAvatarToGroups` derives its
 * marker from `user.profile.image`, so handing it the boot snapshot after changing the profile
 * computes the marker of the OLD image. After any normal boot that image has already been
 * flushed, so the marker would match, the flush would return early, and the new face would
 * reach nobody while this function reported success.
 *
 * So the flush is given a user carrying the image just written. `applyProfileUpdate` still
 * diffs against the boot snapshot and may therefore write when the profile already matches;
 * that is the conservative direction and is left alone deliberately. A redundant write costs
 * one command. A skipped one costs the entire point.
 */
export async function applyBotFaceNow(
  db: Queryable,
  botProfileId: number,
  image: string | undefined,
): Promise<AppliedFace> {
  const { host, bot, simplexUserId, displayName } = requireReadyBot(
    'its face cannot be applied to the running bot',
    botProfileId,
  );

  // THE ONE THING THAT GENUINELY CANNOT BE DONE LIVE, named rather than silently skipped.
  // With no image anywhere there is nothing to write, and writing an image-less profile makes
  // the SDK deep-diff it against the stored one and WIPE the avatar, then propagate the blank
  // to the group. `applyProfileUpdate` refuses for that reason; refusing here first means the
  // operator gets a sentence rather than a button that appears to work.
  if (image === undefined) {
    throw new RuntimeActionUnavailableError(
      `${displayName} has no image to apply: it has no upload of its own, and the deployment ` +
        `has no default avatar either. Upload one for this bot, or set AVATAR_PATH.`,
    );
  }

  // The WORDS ride along (CCB-S5-041, D-209). A profile write carries the whole profile, so
  // applying a face and applying a description are the same operation at the wire; passing the
  // configured words here is what lets "apply now" mean both without a second command and
  // without one silently reverting the other.
  // FRESH FROM THE DATABASE, never `bot.config` (CCB-S5-041, D-210). `bot.config` is the
  // snapshot `listBotsToHost` built at BOOT, so words saved a minute ago are not in it: the
  // apply path read the OLD empty values, `profileDiffers` found no difference, and the button
  // reported success having written nothing. The trap is named two lines below for the image
  // and I walked into it for the words.
  const words = await db.query<{ full_name: string | null; short_descr: string | null }>(
    `SELECT full_name, short_descr FROM cinderella_bot_profiles WHERE id = $1`,
    [botProfileId],
  );
  const wrote = await applyProfileUpdate(host.runtime, simplexUserId, displayName, image, bot.user, {
    fullName: words.rows[0]?.full_name ?? undefined,
    shortDescr: words.rows[0]?.short_descr ?? undefined,
  });

  const flushed = await flushAvatarToGroups(db, {
    // The image just written, NOT the boot snapshot. See above; this is the whole trap.
    user: { ...bot.user, profile: { ...bot.user.profile, image } },
    displayName,
    sendToGroup: (groupId, text) => bot.sendGroupText(groupId, text),
    listGroups: () => host.runtime.listGroups(simplexUserId),
  });

  log.info('runtime: applied a bot face on demand', {
    simplexUserId,
    displayName,
    // What the write ITSELF reported, not an image comparison (D-210). Comparing images
    // answers "did the picture change", which is a different question from "did anything
    // reach the profile" the moment the profile carries words as well.
    profileWritten: wrote,
    groupsFlushed: flushed.sent,
  });

  return {
    displayName,
    simplexUserId,
    profileWritten: wrote,
    groupsFlushed: flushed.sent,
    alreadyCurrent: flushed.alreadyFlushed,
  };
}

/* ── the channel bridge's two actions (CCB-S5-032, D-187) ───────────────────── */

export interface ChannelJoinResult {
  /** What the core's plan said about the link before anything was done. */
  plan: string;
  /** True when a connect command was actually issued (not already joined). */
  connected: boolean;
  /**
   * WHAT HAPPENED, IN A SENTENCE THE OPERATOR CAN ACT ON (CCB-S5-040, D-202).
   *
   * Null only when a join was actually issued. Otherwise this says why not, because the
   * page previously rendered `connected: false` as "Saved." - the same word a real join
   * produces. The operator pressed Join on a channel the core already held as a BROKEN
   * record, was told "Saved", and reasonably concluded nothing had happened. Nothing had.
   */
  note: string | null;
}

/**
 * Connect one bot to a channel (or group) link from the console.
 *
 * The address-creation shape: ask first (`apiConnectPlan`), act second
 * (`apiConnect`), both with the EXPLICIT user id and both through the scheduler
 * (D-171: naming a user makes a command refusable, not unmisroutable, and
 * `apiConnectActiveUser` - which names nobody - is exactly the silent
 * cross-profile execution class this file exists to avoid).
 *
 * Membership arrives via events after the command answers; the caller is told
 * so rather than promised a joined group. `refreshOwnership` runs here because
 * only boot calls it otherwise, and a group the ownership index has never seen
 * is unroutable until restart - the D-171 misrouting shape one step later.
 */
export class NotAChannelLinkError extends Error {
  /** What the core says the link is for, when it says. */
  readonly groupName: string | null;
  constructor(message: string, groupName: string | null) {
    super(message);
    this.name = 'NotAChannelLinkError';
    this.groupName = groupName;
  }
}

/** The group id of a record that was prepared from this link and never became a membership. */
function unfinishedJoin(plan: T.ConnectionPlan): number | null {
  if (plan.type !== 'groupLink' || plan.groupLinkPlan.type !== 'connectingProhibit') return null;
  const g = plan.groupLinkPlan.groupInfo_;
  return g?.preparedGroup !== undefined && String(g.membership.memberStatus) === 'unknown' ? g.groupId : null;
}

export async function connectBotToChannel(
  botProfileId: number,
  link: string,
): Promise<ChannelJoinResult> {
  const { host, bot, simplexUserId, displayName } = requireReadyBot(
    'no channel can be joined',
    botProfileId,
  );
  const trimmed = link.trim();
  if (trimmed === '') throw new RuntimeActionUnavailableError('A channel link is required.');

  const ask = (): ReturnType<RuntimeHost['chat']['apiConnectPlan']> =>
    bot.runScheduled('channel:plan', () => chatOf().apiConnectPlan(simplexUserId, trimmed));
  let [plan, prepared] = await ask();
  // ── A JOIN THAT NEVER GOT THROUGH IS STARTED OVER (CCB-S6-028) ─────────
  //
  // The core prepares a record before it connects, and an attempt that failed in between left
  // it standing: every further press then answered that a record exists. Cleared here, and
  // only when it is exactly that: prepared from a link, and never once a member. The archive
  // is in PostgreSQL and is not touched.
  const leftover = unfinishedJoin(plan);
  if (leftover !== null) {
    log.info('runtime: clearing a channel record whose join never got through', { botProfileId, groupId: leftover });
    await host.runtime.deleteGroupRecord(simplexUserId, leftover);
    [plan, prepared] = await ask();
  }
  const planText = JSON.stringify(plan).slice(0, 200);

  // ── THE PLAN IS READ BY TAG, NOT BY SUBSTRING (D-188) ─────────────────
  //
  // This asked whether a 200-character truncation of stringified JSON CONTAINED
  // "known" or "connecting". Three things were wrong with that, all of them the
  // masking CCB-S3-023 forbids:
  //
  //   1. `ConnectionPlan` has an `error` variant, `{type:'error', chatError}`, and it
  //      arrives inside a SUCCESSFUL `connectionPlan` response - so the SDK returns it
  //      happily. It contains neither substring, so the core saying "I cannot plan this
  //      link" fell through to the connect below and the operator was told `connected:
  //      true`. The core's stated refusal was discarded, unlogged.
  //   2. The link comes back from `apiConnectPlan` carrying the group's own DISPLAY
  //      NAME. A channel called "connecting" would make Join answer "nothing to do"
  //      forever, and the name is not ours to control.
  //   3. `noRelays` and `updateRequired` are real refusals that also fell through.
  //
  // Read by tag. `groupLink` is the shape a channel plans as (a channel IS a group
  // with relays; there is no channel variant), so its inner plan is what decides.
  if (plan.type === 'error') {
    throw new RuntimeActionUnavailableError(
      `The core could not plan that link, so nothing was joined: ${describeChatError({
        chatError: plan.chatError,
      })}`,
    );
  }
  if (plan.type === 'groupLink') {
    const inner = plan.groupLinkPlan.type;
    if (inner === 'known' || inner === 'ownLink' || inner === 'connectingConfirmReconnect' || inner === 'connectingProhibit') {
      // ── ALREADY HELD IS AN ANSWER, NOT A SILENCE (CCB-S5-040, D-202) ──────
      //
      // Joining again would error or fork, so nothing is issued - but "nothing issued" was
      // reported to the page as `connected: false` and rendered as "Saved.", which is what
      // a SUCCESSFUL join says. The distinction that matters to the operator is not
      // known-versus-new, it is whether the record he already has is WORKING. A dead record
      // blocks a fresh join and looks identical to a completed one from this page.
      const known =
        inner === 'known'
          ? plan.groupLinkPlan.groupInfo
          : inner === 'ownLink'
            ? plan.groupLinkPlan.groupInfo
            : inner === 'connectingProhibit'
              ? plan.groupLinkPlan.groupInfo_
              : undefined;
      const knownName = known?.groupProfile?.displayName ?? 'that channel';
      const knownStatus = known?.membership?.memberStatus;
      const knownId = known?.groupId;
      const where = knownId === undefined ? '' : ` (group ${String(knownId)})`;
      const note = membershipIsCurrent(knownStatus)
        ? `"${displayName}" is already subscribed to "${knownName}"${where}, ` +
          `so nothing was joined and nothing needed to be.`
        : `"${displayName}" already holds a record of "${knownName}"${where} and ` +
          `its membership is not current (${String(knownStatus ?? 'unknown')}), so nothing was ` +
          `joined. That record is what blocks a fresh attempt: clear it on the Capture page, ` +
          `then press Join again.`;
      return { plan: planText, connected: false, note };
    }
    // ── IT SAYS CHANNEL, SO IT JOINS A CHANNEL (CCB-S5-033, D-191) ─────────
    //
    // This control sits on the Channel Bridge page and its own label says it joins a
    // channel. It joined an ordinary GROUP without ceremony, and the bot then captured
    // and answered there: a link pasted by accident put her into a room nobody had
    // decided she should be in, and the only way out was the operator's own SimpleX
    // client. A control that accepts more than it claims is wrong on its own terms,
    // independently of whether channel joining works at all.
    //
    // A channel IS a group with relays, which is what tells them apart here:
    // `groupRelays` is non-empty for a channel and empty for a plain group. The refusal
    // NAMES what was pasted, because "that is not a channel link" against a link the
    // operator cannot read is not actionable.
    if (inner === 'ok') {
      const relays = plan.groupLinkPlan.groupSLinkInfo_?.groupRelays ?? [];
      const named = plan.groupLinkPlan.groupSLinkData_?.groupProfile?.displayName;

      // ── A CHANNEL JOINS THROUGH THE PREPARED-GROUP PATH (CCB-S5-038, D-197) ──
      //
      // `apiConnect` is the wrong command for a channel link and the core says so by name:
      // "channel links must be connected via APIConnectPreparedGroup". That command is not in
      // the SDK at 6.5.4 or at 7.0.0, but it IS in the core, as `/_prepare group` followed by
      // `/_connect group #<id>`.
      //
      // TWO STEPS, AND THE ID CROSSES BETWEEN THEM ONLY ONE WAY. `prepareGroupFromLink`
      // returns the id the core just created, and that value is passed straight to
      // `connectPreparedGroup`. It is never taken from the PLAN above, whose `ok` variant
      // carries no group at all, and never from `apiListGroups`, whose ordering promises
      // nothing. A wrong id here joins a different real group and the console cannot undo it.
      if (relays.length > 0) {
        // NOT wrapped in `runScheduled` (CCB-S5-015, D-167). Both of these schedule
        // INTERNALLY, and scheduling from inside a critical section waits for the section
        // that is waiting for it: the re-entry guard would throw, or without it the command
        // would hang for the full 60 s timeout. Two sequential scheduled calls, never nested,
        // which is the same shape the plan and join above already use.
        // EVERY ARGUMENT COMES FROM THE PLAN (D-198, D-200). `prepared` is the resolved
        // `CreatedConnLink`, which serialises as two tokens; `groupSLinkData_` is the
        // channel's profile data; and `direct` says whether the link names an ordinary
        // group or a relay-served channel. None can be derived from `trimmed`, which is
        // why the pasted link is not passed at all.
        //
        // `direct` is read here rather than defaulted to `false`. This block only runs when
        // `relays.length > 0`, so `direct` is false in practice, but the core's own default
        // for the flag is TRUE and getting it wrong is silent: it joins as a direct group,
        // reports success, and nothing ever arrives (D-200). A value that describes the
        // link is read from the link.
        const preparedGroupId = await host.runtime.prepareGroupFromLink(
          simplexUserId,
          prepared,
          plan.groupLinkPlan.groupSLinkData_,
          plan.groupLinkPlan.groupSLinkInfo_?.direct ?? false,
        );
        try {
          await host.runtime.connectPreparedGroup(simplexUserId, preparedGroupId);
        } catch (err) {
          // Nothing stays behind: the record this very press made goes with the failure.
          await host.runtime.deleteGroupRecord(simplexUserId, preparedGroupId).catch((e: unknown) => {
            log.warn('runtime: the record of a failed channel join could not be cleared', {
              preparedGroupId,
              error: describeChatError(e),
            });
          });
          throw err;
        }
        await host.runtime.refreshOwnership();
        log.info('runtime: joined a channel through the prepared-group path', {
          botProfileId,
          preparedGroupId,
          channel: named ?? 'unnamed',
        });
        return { plan: planText, connected: true, note: null };
      }

      // ── A GROUP LINK IS REFUSED OUTRIGHT, NOT CONFIRMED (CCB-S5-040, D-198) ──
      //
      // This shipped as "refuse or require confirmation" and the confirmation was the
      // wrong half. On the Channel Bridge page a group link is a mistake EVERY time:
      // there is no case where the operator means to join an ordinary group from the
      // bridge, so a confirmation does not add a decision, it adds a click - and it
      // offers that click at the exact moment he has already demonstrated he is confused
      // about what he pasted. The one time it happened it put the bot into a group it
      // then captured and answered in, with no way out from the console at all.
      //
      // So: refuse, NAME the group so he can tell what he pasted from what he meant, and
      // say where a group is actually joined. There is no override.
      if (relays.length === 0) {
        throw new NotAChannelLinkError(
          `That is a group link${named ? ` for "${named}"` : ''}, not a channel link, so ` +
            `nothing was joined. The channel bridge only joins channels. A group is joined ` +
            `by invitation on the Foundation page.`,
          named ?? null,
        );
      }
    }
    if (inner === 'noRelays' || inner === 'updateRequired') {
      throw new RuntimeActionUnavailableError(
        inner === 'noRelays'
          ? 'That channel link names no relays, so this bot cannot receive its posts. Nothing was joined.'
          : 'That channel link needs a newer SimpleX core than this deployment runs. Nothing was joined.',
      );
    }
  }

  // A prepared link is what `apiConnect` sends. Without one the command collapses to
  // "/_connect <userId>", which is byte-identical to the CREATE-AN-INVITATION-LINK
  // command: a join would silently become an address creation. Refused by name instead.
  if (prepared === undefined || prepared === null) {
    throw new RuntimeActionUnavailableError(
      'The core planned that link but returned nothing to connect with, so nothing was joined.',
    );
  }

  await bot.runScheduled('channel:join', () => chatOf().apiConnect(simplexUserId, false, prepared));
  // Two sequential scheduled calls plus a refresh, never nested (CCB-S5-015).
  await host.runtime.refreshOwnership();
  return { plan: planText, connected: true, note: null };
}

/* ── leaving a room, and clearing a record of one that ended (CCB-S5-034) ───── */

/**
 * What the console needs to know about one of a bot's group records.
 *
 * `active` is the whole point: it is what makes "leave" and "clear" different operations
 * rather than two names for the same button.
 */
export interface BotGroupRecord {
  groupId: number;
  displayName: string;
  active: boolean;
  memberStatus: string;
}

/** Every group record this bot holds, ended ones included and marked. */
export async function listBotGroupRecords(botProfileId: number): Promise<BotGroupRecord[]> {
  const { host, simplexUserId } = requireReadyBot('its rooms cannot be listed', botProfileId);
  const groups = await host.runtime.listGroups(simplexUserId);
  return groups.map((g) => {
    const memberStatus = String(g.membership?.memberStatus ?? 'unknown');
    return {
      groupId: g.groupId,
      // The group's own name (D-193), so a confirmation says what the operator calls it.
      displayName: g.groupProfile?.displayName || g.localDisplayName,
      // FAILS CLOSED (D-201). This feeds the operator's list AND the leave/clear
      // decisions, so an unrecognised status must not read as a membership.
      active: membershipIsCurrent(g.membership?.memberStatus),
      memberStatus,
    };
  });
}

/**
 * Leave a room, as this bot.
 *
 * Irreversible from the product's side: rejoining needs a link the bot does not keep, so the
 * console asks first and names the room. The ARCHIVE IS UNTOUCHED - every message already
 * captured stays in PostgreSQL, stays published if its sender consented, and stays searchable.
 * Leaving stops new messages arriving; it does not retract the old ones.
 */
export async function leaveRoom(botProfileId: number, groupId: number): Promise<BotGroupRecord> {
  const { host, simplexUserId, displayName } = requireReadyBot(
    'it cannot leave a room',
    botProfileId,
  );
  const records = await listBotGroupRecords(botProfileId);
  const record = records.find((r) => r.groupId === groupId);
  if (record === undefined) {
    throw new RuntimeActionUnavailableError(
      `Bot "${displayName}" has no record of group ${String(groupId)}, so there is nothing to leave.`,
    );
  }
  if (!record.active) {
    throw new RuntimeActionUnavailableError(
      `"${displayName}" is not in "${record.displayName}" any more (${record.memberStatus}), so ` +
        `there is nothing to leave. You can clear the leftover record instead.`,
    );
  }
  await host.runtime.leaveGroup(simplexUserId, groupId);
  // The page reads the INDEX, so an action that changes membership must rebuild it or the
  // operator is shown the world as it was before he acted (D-201).
  await refreshRoomsNow();
  log.info('runtime: a bot left a room on request', { botProfileId, groupId, displayName });
  return record;
}

/**
 * Clear the local record of a membership that has already ended.
 *
 * REFUSES while the membership is current, which is the load-bearing half. Deleting the
 * record of a group the bot is still in would leave it in that group from every other
 * member's point of view with nothing here to show it, and no way to leave afterwards - a
 * worse state than the one being tidied. Leave first, then clear.
 */
export async function clearEndedRoomRecord(
  botProfileId: number,
  groupId: number,
): Promise<BotGroupRecord> {
  const { host, simplexUserId, displayName } = requireReadyBot(
    'a record cannot be cleared',
    botProfileId,
  );
  const records = await listBotGroupRecords(botProfileId);
  const record = records.find((r) => r.groupId === groupId);
  if (record === undefined) {
    throw new RuntimeActionUnavailableError(
      `Bot "${displayName}" has no record of group ${String(groupId)}; nothing to clear.`,
    );
  }
  if (record.active) {
    throw new RuntimeActionUnavailableError(
      `"${displayName}" is STILL IN "${record.displayName}". Clearing the record now would ` +
        `leave it in the group with nothing here to show it, and no way to leave afterwards. ` +
        `Leave the room first, then clear the record.`,
    );
  }
  await host.runtime.deleteGroupRecord(simplexUserId, groupId);
  // Rebuild the index BEFORE returning (D-201). Without this the clear succeeded and the
  // page kept rendering the cleared row, so the next press answered "no record of group N"
  // - a correct refusal that reads exactly like a control that never worked.
  await refreshRoomsNow();
  log.info('runtime: an ended room record was cleared', { botProfileId, groupId, displayName });
  return record;
}

export interface DiscoveredChannel {
  sourceGroupId: number;
  channelName: string;
  link: string | null;
}

/**
 * Which of this bot's groups the core reports as CHANNELS, for the console's
 * mapping picker and the known-channels table. The first reader of
 * `useRelays` / `publicGroup.groupType` in this codebase (D-105 noted): a group
 * is a channel when the core says either.
 */
export async function discoverBotChannels(botProfileId: number): Promise<DiscoveredChannel[]> {
  const { host, simplexUserId } = requireReadyBot('no channels can be listed', botProfileId);
  const groups = await host.runtime.listGroups(simplexUserId);
  return groups
    .filter(
      (g) =>
        g.useRelays === true ||
        (g.groupProfile.publicGroup?.groupType as string | undefined) === 'channel',
    )
    .map((g) => ({
      sourceGroupId: g.groupId,
      channelName: g.groupProfile.displayName || g.localDisplayName,
      link: g.viaGroupLinkUri ?? null,
    }));
}

/* ────────────────────────────────────────────────────────────────────────────
 * The core's own copy (CCB-S5-054, D-240)
 * ──────────────────────────────────────────────────────────────────────────── */

export interface CoreRetention {
  botProfileId: number;
  displayName: string;
  /** Seconds. 0 means the core keeps everything for ever, which is the shipped state. */
  seconds: number;
}

/**
 * What the core is currently keeping, per hosted bot, read from the core itself.
 *
 * Read rather than remembered on purpose (D-205). The value lives in the core's own
 * database, one per SimpleX profile, and a console that showed our copy of the number
 * would keep saying "a month" after a profile was restored from a backup that says
 * for ever. A bot whose core call fails reports its fault instead of a number, because
 * "we could not ask" and "it keeps nothing" must not render identically.
 */
export async function readCoreRetention(): Promise<
  { ok: CoreRetention[]; failed: { displayName: string; error: string }[] }
> {
  const ok: CoreRetention[] = [];
  const failed: { displayName: string; error: string }[] = [];
  for (const identity of hostedIdentities()) {
    try {
      const { host, simplexUserId } = requireReadyBot(
        'core retention cannot be read',
        identity.botProfileId,
      );
      ok.push({
        botProfileId: identity.botProfileId,
        displayName: identity.displayName,
        seconds: await host.runtime.getChatItemTTL(simplexUserId),
      });
    } catch (err) {
      failed.push({
        displayName: identity.displayName,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { ok, failed };
}

/**
 * Sets what the core keeps, for EVERY hosted profile.
 *
 * Deployment-wide rather than per bot, and that is the honest scope: the question is how
 * long this HOST keeps a second copy of everything said in every room it is in, which is
 * one answer for the machine rather than a personality setting. Applying it per bot would
 * let one profile quietly keep for ever what another had been told to drop, and the
 * operator would have no page on which to see that.
 *
 * Every profile is attempted and every failure is collected, because a partial apply that
 * reported the first error would leave the operator believing the whole host was covered.
 */
export async function setCoreRetention(
  seconds: number,
): Promise<{ applied: string[]; failed: { displayName: string; error: string }[] }> {
  const applied: string[] = [];
  const failed: { displayName: string; error: string }[] = [];
  for (const identity of hostedIdentities()) {
    try {
      const { host, simplexUserId } = requireReadyBot(
        'core retention cannot be set',
        identity.botProfileId,
      );
      await host.runtime.setChatItemTTL(simplexUserId, seconds);
      applied.push(identity.displayName);
    } catch (err) {
      failed.push({
        displayName: identity.displayName,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { applied, failed };
}
