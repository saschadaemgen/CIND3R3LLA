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
import { log } from '../../log.js';
import type { Queryable } from '../../db/pool.js';
import { applyProfileUpdate, type HostedBot, type RuntimeHost } from './host.js';
import { describeChatError, plainServerError } from './chat-error.js';
import { membershipIsCurrent, refreshRoomsNow } from '../../capture/room-service.js';
import { heldChannelLink, isChannelRecord } from '../../capture/rooms.js';
import { attemptEnded, attemptRunning, attemptStarted, forgetAttempt } from '../../capture/channel-state.js';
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
  /** A connect command is on its way. NOT that the bot is in the channel: `channelState` says that. */
  started: boolean;
  /** The record it runs on, or the one that is there already. */
  groupId: number | null;
  /** The record this one takes the place of, whose pairings belong to the new one. */
  replaced: number | null;
  /** Why nothing was started, in a sentence the operator can act on (D-202). Null when it was. */
  note: string | null;
}

/** The two forms of a channel's link. Never shown, never logged. */
export interface HeldLink {
  connFullLink: string;
  connShortLink?: string | undefined;
}

/** What the caller wants to do when a join it started has ended without getting through. */
export interface JoinHooks {
  /** Reports the failure and returns the sentence the page shows. */
  onFailed?: (err: unknown) => string;
  /** The record is made and nothing was sent yet: what belongs to it has to be written down now. */
  onPrepared?: (record: { groupId: number; replaced: number | null; link: HeldLink }) => Promise<void>;
}

export class NotAChannelLinkError extends Error {
  /** What the core says the link is for, when it says. */
  readonly groupName: string | null;
  constructor(message: string, groupName: string | null) {
    super(message);
    this.name = 'NotAChannelLinkError';
    this.groupName = groupName;
  }
}

/** The core has taken the request. A channel then answers within seconds; after this it will not. */
export const joinTiming = { answerMs: 120_000, lookMs: 2_000 };

export class ChannelSilentError extends Error {
  constructor() {
    super(
      'The SimpleX servers took the request, but the channel did not answer within two minutes. ' +
        'Try again in a few minutes. If it keeps failing, ask whoever runs the channel whether its link still works.',
    );
    this.name = 'ChannelSilentError';
  }
}

type ReadyBot = ReturnType<typeof requireReadyBot>;
type HeldGroup = Awaited<ReturnType<RuntimeHost['runtime']['listGroups']>>[number];

/**
 * Connects a prepared record and watches it until the bot is IN the channel or it is clear that it
 * will not be (CCB-S6-046). The page is not held up by it: `channelState` says "Connecting" from
 * here on, and each end of it rebuilds the room index, which is what every page reads.
 *
 * A record whose join failed STAYS, unlike before: it holds the link, and with it "Connect again"
 * is one press.
 */
async function startConnecting(
  { host, simplexUserId }: ReadyBot,
  botProfileId: number,
  groupId: number,
  replaced: number | null,
  link: HeldLink,
  hooks: JoinHooks,
): Promise<void> {
  const record = { botProfileId, groupId };
  await hooks.onPrepared?.({ groupId, replaced, link });
  attemptStarted(record);
  await host.runtime.refreshOwnership();
  await refreshRoomsNow();
  void (async () => {
    try {
      await host.runtime.connectPreparedGroup(simplexUserId, groupId);
      const until = Date.now() + joinTiming.answerMs;
      for (;;) {
        // Removed or cleared while it was under way: nothing is left to watch.
        if (!attemptRunning(record)) return;
        const g = (await host.runtime.listGroups(simplexUserId)).find((x) => x.groupId === groupId);
        if (membershipIsCurrent(g?.membership?.memberStatus)) break;
        if (Date.now() >= until) throw new ChannelSilentError();
        await new Promise<void>((done) => {
          setTimeout(done, joinTiming.lookMs).unref();
        });
      }
      await refreshRoomsNow();
      attemptEnded(record, null);
      log.info('runtime: a bot is in a channel', record);
    } catch (err) {
      if (!attemptRunning(record)) return;
      const said = hooks.onFailed?.(err) ?? plainServerError(err) ?? 'It did not get through.';
      attemptEnded(record, said);
      log.warn('runtime: a channel join did not get through', { ...record, error: describeChatError(err) });
      await refreshRoomsNow();
    }
  })();
}

/**
 * Starts over from a record the core still holds, with the link in it.
 *
 * NOT by connecting the same record once more: a try that got as far as the servers has already
 * written the channel's owner into it, and the core then refuses every further one with a UNIQUE
 * constraint (measured on 7.2.0 with a channel of our own, CCB-S6-046). The new record is prepared
 * BEFORE the old one goes, and nothing here needs the network, so the link is never lost.
 */
async function startOver(
  ready: ReadyBot,
  botProfileId: number,
  g: HeldGroup,
  hooks: JoinHooks,
): Promise<ChannelJoinResult> {
  const { host, simplexUserId } = ready;
  const link = g.preparedGroup?.connLinkToConnect;
  if (!link) throw new RuntimeActionUnavailableError('The chat program no longer holds the link of this channel.');
  const groupId = await host.runtime.prepareGroupFromLink(simplexUserId, link, { groupProfile: g.groupProfile }, false);
  forgetAttempt({ botProfileId, groupId: g.groupId });
  await host.runtime.deleteGroupRecord(simplexUserId, g.groupId);
  log.info('runtime: a channel join is started over', { botProfileId, before: g.groupId, groupId });
  await startConnecting(ready, botProfileId, groupId, g.groupId, link, hooks);
  return { started: true, groupId, replaced: g.groupId, note: null };
}

const nothingStarted = (groupId: number | null, note: string): ChannelJoinResult => ({
  started: false,
  groupId,
  replaced: null,
  note,
});

/** A record made from a link whose join never got through, or null for any other. */
const neverIn = (g: HeldGroup | undefined): HeldGroup | null =>
  g?.preparedGroup !== undefined && String(g.membership.memberStatus) === 'unknown' ? g : null;

type Planned = Awaited<ReturnType<ReturnType<typeof chatOf>['apiConnectPlan']>>;
type GroupAnswer = Extract<Planned[0], { type: 'groupLink' }>['groupLinkPlan'];
type OpenAnswer = Extract<GroupAnswer, { type: 'ok' }>;

/** A link the core knows as a channel's: one that can be joined, or one it holds a record of. */
type ChannelPlan =
  | { open: OpenAnswer; prepared: Planned[1]; name: string; image: string | undefined }
  | { open: null; held: HeldGroup | undefined; name: string };

/** Asks the core what a link is, and refuses everything that is no channel. Joins nothing. */
async function planChannel({ bot, simplexUserId }: ReadyBot, botProfileId: number, link: string): Promise<ChannelPlan> {
  const trimmed = link.trim();
  if (trimmed === '') throw new RuntimeActionUnavailableError('A channel link is required.');

  const [plan, prepared] = await bot.runScheduled('channel:plan', () =>
    chatOf().apiConnectPlan(simplexUserId, trimmed),
  );

  // ── THE PLAN IS READ BY TAG, NOT BY SUBSTRING (D-188) ─────────────────
  //
  // `ConnectionPlan` has an `error` variant that arrives inside a SUCCESSFUL response, and the
  // names in a plan are not ours: a channel may be called "connecting".
  if (plan.type === 'error') {
    const detail = { chatError: plan.chatError };
    log.warn('runtime: the core could not read a channel link', { botProfileId, error: describeChatError(detail) });
    throw new RuntimeActionUnavailableError(
      plainServerError(detail) ?? 'The chat program could not read that link, so nothing was joined. Check that it was copied whole.',
    );
  }
  if (plan.type !== 'groupLink') {
    throw new NotAChannelLinkError(
      'That is the link of a person or an invitation, not of a channel, so nothing was joined.',
      null,
    );
  }
  const answer = plan.groupLinkPlan;

  // ── ALREADY HELD IS AN ANSWER, NOT A SILENCE (D-202) ──────────────────
  //
  // A record that never became a membership comes back as `known` for a channel's short link and as
  // `connectingProhibit` for a full one. CCB-S6-028 looked for the second alone, so the press of
  // 2026-12-27 was refused although the way round the unreachable server was there by then.
  if (answer.type !== 'ok' && answer.type !== 'noRelays' && answer.type !== 'updateRequired') {
    const g =
      answer.type === 'known' || answer.type === 'ownLink'
        ? answer.groupInfo
        : answer.type === 'connectingProhibit'
          ? answer.groupInfo_
          : undefined;
    return { open: null, held: g, name: g?.groupProfile.displayName ?? 'that channel' };
  }
  if (answer.type === 'noRelays' || answer.type === 'updateRequired') {
    throw new RuntimeActionUnavailableError(
      answer.type === 'noRelays'
        ? 'That channel link names no relays, so this bot cannot receive its posts. Nothing was joined.'
        : 'That channel link needs a newer SimpleX core than this deployment runs. Nothing was joined.',
    );
  }

  // ── A GROUP LINK IS REFUSED OUTRIGHT, NOT CONFIRMED (D-191, D-198) ────
  //
  // A channel IS a group with relays, which is what tells them apart. The refusal names the group,
  // so he can tell what he pasted from what he meant, and says where a group is joined.
  const relays = answer.groupSLinkInfo_?.groupRelays ?? [];
  const profile = answer.groupSLinkData_?.groupProfile;
  if (relays.length === 0) {
    throw new NotAChannelLinkError(
      `That is a group link${profile ? ` for "${profile.displayName}"` : ''}, not a channel link, so ` +
        `nothing was joined. The channel bridge only joins channels. A group is joined ` +
        `by invitation, under Engine, Bot setup.`,
      profile?.displayName ?? null,
    );
  }
  return { open: answer, prepared, name: profile?.displayName ?? 'A channel', image: profile?.image };
}

/** What a channel is before anything is joined (CCB-S6-049). The link in it is never shown or logged. */
export interface ChannelSeen {
  name: string;
  /** Its picture as the core gives it, not cleaned. */
  image: string | undefined;
  /** The long link, which its key is made of. */
  fullLink: string | null;
  shortLink: string | null;
  state: 'new' | 'in' | 'connecting';
  groupId: number | null;
}

/** Reads name and picture of a channel off its link. Nothing is joined and no record is made. */
export async function lookAtChannel(botProfileId: number, link: string): Promise<ChannelSeen> {
  const ready = requireReadyBot('no link can be read', botProfileId);
  const plan = await planChannel(ready, botProfileId, link);
  if (plan.open !== null) {
    return {
      name: plan.name,
      image: plan.image,
      fullLink: plan.prepared.connFullLink || null,
      shortLink: plan.prepared.connShortLink ?? null,
      state: 'new',
      groupId: null,
    };
  }
  const g = plan.held;
  if (g !== undefined && !isChannelRecord(g)) {
    throw new NotAChannelLinkError(`That is the link of the group "${plan.name}". A channel link has /c# in it.`, plan.name);
  }
  const groupId = g?.groupId ?? null;
  return {
    name: plan.name,
    image: g?.groupProfile.image,
    fullLink: g?.viaGroupLinkUri ?? g?.preparedGroup?.connLinkToConnect.connFullLink ?? null,
    shortLink: g === undefined ? null : heldChannelLink(g),
    state: membershipIsCurrent(g?.membership.memberStatus)
      ? 'in'
      : groupId !== null && attemptRunning({ botProfileId, groupId })
        ? 'connecting'
        : 'new',
    groupId,
  };
}

/** The links the core holds of a channel's records, for whoever has to know it again after they are gone. */
export async function heldLinks(botProfileId: number, groupIds: readonly number[]): Promise<string[]> {
  const { host, simplexUserId } = requireReadyBot('a channel cannot be read', botProfileId);
  return (await host.runtime.listGroups(simplexUserId))
    .filter((g) => groupIds.includes(g.groupId))
    .flatMap((g) => heldChannelLink(g) ?? []);
}

/**
 * Joins one bot to a channel by its link: asks the core what the link is, prepares a record and
 * starts connecting it. Every command carries the user id and goes through the scheduler (D-171).
 */
export async function connectBotToChannel(
  botProfileId: number,
  link: string,
  hooks: JoinHooks = {},
  /** A record of the same channel that is over, and goes as soon as the new one is there. */
  replaces: number | null = null,
): Promise<ChannelJoinResult> {
  const ready = requireReadyBot('no channel can be joined', botProfileId);
  const { host, simplexUserId, displayName } = ready;
  const plan = await planChannel(ready, botProfileId, link);
  if (plan.open === null) {
    const { held: g, name } = plan;
    const id = g?.groupId ?? null;
    if (membershipIsCurrent(g?.membership.memberStatus)) {
      return nothingStarted(id, `"${displayName}" is already in "${name}", so nothing was joined and nothing needed to be.`);
    }
    if (id !== null && attemptRunning({ botProfileId, groupId: id })) {
      return nothingStarted(id, `"${displayName}" is already connecting to "${name}". Its row says when it is done.`);
    }
    const never = neverIn(g);
    if (never !== null) return startOver(ready, botProfileId, never, hooks);
    return nothingStarted(
      id,
      `"${displayName}" already holds a record of "${name}" and is not in it, so nothing was joined. ` +
        'Its row in the list says what can be done.',
    );
  }

  // ── A CHANNEL JOINS THROUGH THE PREPARED-GROUP PATH (D-197, D-198, D-200) ──
  //
  // `apiConnect` refuses a channel link by name. Two scheduled commands, never nested (D-167): the
  // id to connect is the one `prepareGroupFromLink` returned and comes from nowhere else, and every
  // argument is the plan's. `direct` is read from the link: the core's own default is TRUE, which
  // joins as an ordinary group, reports success, and nothing ever arrives.
  const groupId = await host.runtime.prepareGroupFromLink(
    simplexUserId,
    plan.prepared,
    plan.open.groupSLinkData_,
    plan.open.groupSLinkInfo_?.direct ?? false,
  );
  // Before anything reads the rooms: a record that goes while they are read fails that reading.
  if (replaces !== null) await host.runtime.deleteGroupRecord(simplexUserId, replaces);
  await startConnecting(ready, botProfileId, groupId, replaces, plan.prepared, hooks);
  return { started: true, groupId, replaced: replaces, note: null };
}

/** "Connect again" on a channel's row: with the link the core still holds. */
export async function connectChannelAgain(
  botProfileId: number,
  groupId: number,
  hooks: JoinHooks = {},
): Promise<ChannelJoinResult> {
  const ready = requireReadyBot('no channel can be joined', botProfileId);
  const { host, simplexUserId, displayName } = ready;
  const g = (await host.runtime.listGroups(simplexUserId)).find((x) => x.groupId === groupId);
  if (g === undefined || !isChannelRecord(g)) {
    throw new RuntimeActionUnavailableError('The chat program holds no record of that channel any more. Join it with its link.');
  }
  const name = g.groupProfile.displayName;
  if (membershipIsCurrent(g.membership.memberStatus)) {
    return nothingStarted(groupId, `"${displayName}" is in "${name}", so nothing had to be done.`);
  }
  if (attemptRunning({ botProfileId, groupId })) {
    return nothingStarted(groupId, `"${displayName}" is already connecting to "${name}". Its row says when it is done.`);
  }
  if (g.preparedGroup?.connLinkToConnect.connShortLink) return startOver(ready, botProfileId, g, hooks);
  const link = heldChannelLink(g);
  if (link === null) {
    throw new RuntimeActionUnavailableError('The chat program no longer holds the link of this channel. Paste it in the row.');
  }
  return connectBotToChannel(botProfileId, link, hooks, groupId);
}

/**
 * Takes a bot out of a channel and clears what the core holds of it, whatever state it is in.
 * Returns the records it was a member through, for the history.
 */
export async function removeBotFromChannel(botProfileId: number, groupIds: readonly number[]): Promise<BotGroupRecord[]> {
  const { host, simplexUserId } = requireReadyBot('a channel cannot be removed', botProfileId);
  // First, so that an attempt under way stops being watched and says nothing afterwards.
  for (const groupId of groupIds) forgetAttempt({ botProfileId, groupId });
  const left: BotGroupRecord[] = [];
  try {
    for (const groupId of groupIds) {
      const record = (await listBotGroupRecords(botProfileId)).find((r) => r.groupId === groupId);
      if (record === undefined) continue;
      // 'accepted' is a join the channel's servers may already know of: they are told as well.
      if (record.active || record.memberStatus === 'accepted') await host.runtime.leaveGroup(simplexUserId, groupId);
      if (record.active) left.push(record);
      await host.runtime.deleteGroupRecord(simplexUserId, groupId);
      log.info('runtime: a bot was taken out of a channel on request', { botProfileId, groupId, wasIn: record.active });
    }
  } finally {
    await refreshRoomsNow();
  }
  return left;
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
    // One she never got into is on the page from its record, and is no channel to bring over.
    .filter((g) => isChannelRecord(g) && membershipIsCurrent(g.membership?.memberStatus))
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

/** A group whose messages disappear after a time its owner set (CCB-S6-072). */
export interface GroupTimer {
  groupId: number;
  name: string;
  seconds: number;
}

/** Read from the core at the moment of asking, because the group's owner can change it any day. */
export async function readGroupTimers(): Promise<{ timers: GroupTimer[]; failed: string[] }> {
  const out: { timers: GroupTimer[]; failed: string[] } = { timers: [], failed: [] };
  for (const identity of hostedIdentities()) {
    try {
      const { host, simplexUserId } = requireReadyBot('its groups cannot be read', identity.botProfileId);
      for (const g of await host.runtime.listGroups(simplexUserId)) {
        const timer = g.fullGroupPreferences?.timedMessages;
        if (isChannelRecord(g) || !membershipIsCurrent(g.membership?.memberStatus)) continue;
        if (String(timer?.enable) !== 'on' || !timer?.ttl) continue;
        if (out.timers.some((t) => t.groupId === g.groupId)) continue;
        out.timers.push({ groupId: g.groupId, name: g.groupProfile?.displayName || g.localDisplayName, seconds: timer.ttl });
      }
    } catch (err) {
      out.failed.push(identity.displayName);
      log.warn(`runtime: the group timers of one bot could not be read (${describeChatError(err)})`);
    }
  }
  return out;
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
