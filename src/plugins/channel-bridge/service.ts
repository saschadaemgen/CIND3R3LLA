/**
 * The bridge's orchestration (CCB-S5-032, D-187): intake, the tick, and
 * propagation. The DECISIONS live in cadence.ts and loop.ts, both pure; the
 * TABLES live in store.ts; the TRANSPORT is bot/bridge-port.ts. This file joins
 * them, and everything it needs arrives through {@link BridgeDeps} so
 * `verify:bridge` can drive the whole composition with fakes.
 *
 * ── NO MODEL, ANYWHERE, AND THAT IS A SECURITY PROPERTY ──────────────────────
 *
 * A channel post is text the application did not write. It is forwarded
 * VERBATIM: no summarising, no rewording, no model call on this path at all, so
 * there is nothing for a hostile channel post to instruct. The only sentences
 * added are the application's own persona lines, filled by `fillPersona` and
 * appended after the post. `verify:bridge` asserts the absence structurally
 * (this module must not import the reply generator) and behaviourally (a spy on
 * `personalize` sees nothing during a forward).
 *
 * The residue a member should still understand: her forwarded announcement is
 * her own message, so it enters her conversation MEMORY like everything she
 * says, fenced exactly as member text is (D-147). A channel post full of
 * instructions is no more privileged there than a member typing the same words.
 */

import { stat } from 'node:fs/promises';
import type { Queryable } from '../../db/pool.js';
import type { ChannelPost } from '../../bot/parse.js';
import type { CapturedFile } from '../../capture/message.js';
import type { BridgeSendPort, BridgeSentMessage } from '../../bot/bridge-port.js';
import { parseSentGroupItem } from '../../bot/parse.js';
import { insertBotMessage, rewriteAnnouncement } from '../../db/bot-messages.js';
import { markDeleted } from '../../db/messages.js';
import { log } from '../../log.js';
import { status } from '../../web/status.js';
import {
  AT_ONCE,
  afterAnnouncement,
  planTick,
  repeatsOf,
  composeAnnouncement,
  type PendingPost,
} from './cadence.js';
import { buildOrigin, channelKeyFor } from './origin.js';
import {
  announcementsPerPairing,
  applyAnnouncementOutcome,
  applyPostEdit,
  bridgeForwardLog,
  getBridgeMapping,
  getBridgePost,
  insertBridgePost,
  isOwnBridgeSend,
  listBridgeChannels,
  listBridgeMappings,
  liveForwardsForPost,
  markPostsDeleted,
  memberMessagesSince,
  pendingBridgePosts,
  postsInSentMessage,
  recordBridgeForward,
  resolveBridgePost,
  sentContentOf,
  setMappingLastSent,
  setPostMedia,
  touchChannelPostAt,
  upsertBridgeChannel,
  whyWithoutFile,
  type BridgeChannel,
  type BridgeMapping,
  type BridgePostRow,
} from './store.js';
import { archiveCarriedPosts, syncStreamPost, withdrawStreamPosts } from './stream-posts.js';
import { noteChannelLook } from './looks.js';
import { noteBridgeError, noteBridgeTick } from './bridge-log.js';
import { describeChatError } from '../../bot/runtime/chat-error.js';

/** The persona lines for one destination, pre-filled by the wiring. */
export interface BridgeLines {
  lang: string;
  attributionFor: (channelName: string, postedAt: Date) => string;
  remainderLine: (channelName: string, n: number) => string;
}

export interface BridgeDeps {
  db: Queryable;
  /** Null while nothing is hosting; the tick then does nothing, loudly in debug. */
  port: () => BridgeSendPort | null;
  /** The per-bot capability switch (D-175). Absent capability stores nothing. */
  isEnabledFor: (botProfileId: number) => boolean;
  /** The application-written lines, in the destination bot's language. */
  linesFor: (botProfileId: number) => BridgeLines;
  /** Receives a channel file's bytes and stores them; null when media is unwired. */
  storeMedia:
    | ((botProfileId: number, postId: number, file: CapturedFile) => Promise<{
        path: string;
        mime: string;
        size: number;
      }>)
    | null;
  /** The deployment bound on a re-hosted file, in bytes. */
  maxFileBytes: () => number;
  /**
   * The retention bound on stored files (CCB-S5-064): read per tick, so the operator's
   * save takes effect on the next tick rather than the next boot, like everything else
   * here.
   */
  mediaRetention: () => { enabled: boolean; days: number };
  /** Where the re-hosted files live; null when nothing is hosting (no sweep then). */
  mediaRoot: string | null;
  /**
   * The ARCHIVE's media tree (CCB-S6-038), for the one row a carried post gets of its own.
   * Null when nothing is hosting: then none is written.
   */
  archiveMediaRoot?: string | null;
  /** For the still of a linked video; the checks pass their own. */
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

const megabytes = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** How many posts one look brings into a group at once. The rest have their turn a minute later. */
const AT_ONCE_PER_LOOK = 10;

const nowOf = (deps: BridgeDeps): Date => (deps.now ? deps.now() : new Date());

/* ── intake ───────────────────────────────────────────────────────────────── */

/**
 * A channel post arrived on one bot's event stream.
 *
 * Persisted for every KNOWN-OR-EVIDENT channel while the capability is on for
 * the bot: the post table is what "how far back may a post be" reaches into, so
 * a post that arrived before its mapping did can still be announced within the
 * age window. A bot the plugin is off for stores NOTHING - that is the
 * absent-capability property, and `verify:bridge` proves it with a spy.
 *
 * THE LOOP READBACK RUNS HERE, before anything is stored as announceable: a
 * post whose shared message id matches a message this bot's bridge sent is the
 * bridge's own product arriving back through a channel, and it is recorded
 * loop-refused - visibly, never silently (loop.ts states the model and the
 * limit).
 */
export async function intakeChannelPost(
  deps: BridgeDeps,
  botProfileId: number,
  post: ChannelPost,
): Promise<{ stored: boolean; loopRefused: boolean }> {
  if (!deps.isEnabledFor(botProfileId)) return { stored: false, loopRefused: false };

  await upsertBridgeChannel(deps.db, {
    botProfileId,
    sourceGroupId: post.groupId,
    channelName: post.channelName,
    link: post.viaLink,
  });
  await touchChannelPostAt(deps.db, botProfileId, post.groupId, new Date(post.postedAt));
  await noteChannelLook(deps.db, botProfileId, post);

  const inserted = await insertBridgePost(deps.db, {
    botProfileId,
    sourceGroupId: post.groupId,
    sharedMsgId: post.sharedMsgId,
    itemId: post.itemId,
    text: post.text,
    formatted: post.formatted,
    postedAt: new Date(post.postedAt),
    media: post.media,
  });
  if (!inserted.created) return { stored: true, loopRefused: false };

  if (post.sharedMsgId !== null && (await isOwnBridgeSend(deps.db, botProfileId, post.sharedMsgId))) {
    await resolveBridgePost(deps.db, inserted.id, 'loop-refused', true, null);
    return { stored: true, loopRefused: true };
  }

  // Media is fetched ON ARRIVAL, not at announce time: the relays keep a file
  // for roughly 48 hours and a repeat can be scheduled past that, so waiting
  // would hold a dead link. What that costs is the briefing's question, and the
  // answer is stated: a duplicate copy of every mapped channel file, bounded by
  // maxFileBytes, on the deployment's own disk.
  if (post.file !== undefined) {
    const cap = deps.maxFileBytes();
    if (post.file.fileSize > cap) {
      await setPostMedia(deps.db, inserted.id, {
        state: 'too-large',
        error: `${megabytes(post.file.fileSize)}, and up to ${megabytes(cap)} are fetched`,
      });
    } else if (deps.storeMedia === null) {
      await setPostMedia(deps.db, inserted.id, {
        state: 'failed',
        error: 'she was not running',
      });
    } else {
      await setPostMedia(deps.db, inserted.id, { state: 'pending' });
      try {
        const stored = await deps.storeMedia(botProfileId, inserted.id, post.file);
        await setPostMedia(deps.db, inserted.id, {
          state: 'stored',
          path: stored.path,
          mime: stored.mime,
          size: stored.size,
        });
        // A post carried while its file was still on the way already has its row.
        await syncStreamPost(deps, inserted.id, { create: false });
      } catch (error) {
        // A fault, not a choice (CCB-S3-023): the file was wanted and the fetch
        // failed, so the state says so and the console shows it. While the file is on
        // its way the post waits for it (`tickOneMapping`); from here on it goes without.
        const message = describeChatError(error);
        await setPostMedia(deps.db, inserted.id, { state: 'failed', error: message });
        log.error(
          `bridge: receiving a channel file for post ${String(inserted.id)} failed: ${message}`,
        );
        noteBridgeError('media', error);
      }
    }
  }

  return { stored: true, loopRefused: false };
}

/** The source post was edited; the copy follows (see propagateForPost). */
export async function intakeChannelEdit(
  deps: BridgeDeps,
  botProfileId: number,
  post: ChannelPost,
): Promise<number | null> {
  if (!deps.isEnabledFor(botProfileId)) return null;
  const postId = await applyPostEdit(
    deps.db,
    botProfileId,
    post.groupId,
    post.itemId,
    post.text,
    nowOf(deps),
    post.formatted,
  );
  // The stream follows here and not with the group's copies: it needs no transport.
  if (postId !== null) await syncStreamPost(deps, postId, { create: false });
  return postId;
}

/** The source posts were deleted; every copy is withdrawn (see propagateForPost). */
export async function intakeChannelDeletion(
  deps: BridgeDeps,
  botProfileId: number,
  sourceGroupId: number,
  itemIds: readonly number[],
): Promise<number[]> {
  await withdrawStreamPosts(deps.db, botProfileId, sourceGroupId, itemIds);
  if (!deps.isEnabledFor(botProfileId)) return [];
  return await markPostsDeleted(deps.db, botProfileId, sourceGroupId, itemIds, nowOf(deps));
}

/* ── the tick ─────────────────────────────────────────────────────────────── */

export interface TickReport {
  mappingsConsidered: number;
  announcementsSent: number;
  postsResolved: number;
}

/**
 * One pass over every enabled mapping. Called by the recurring queue job.
 *
 * AT-LEAST-ONCE, and the window is stated: `last_sent_at` moves only after a
 * successful send, so a tick that crashes BEFORE sending re-plans identically
 * and loses nothing, while a crash in the narrow gap between the send landing
 * and the bookkeeping landing double-announces once on the retry. The reverse
 * ordering would convert the same crash into a silently LOST announcement with
 * records claiming it went out, which is the worse lie.
 */
export async function runBridgeTick(deps: BridgeDeps): Promise<TickReport> {
  const report: TickReport = { mappingsConsidered: 0, announcementsSent: 0, postsResolved: 0 };
  const port = deps.port();
  const mappings = await listBridgeMappings(deps.db);
  const channels = await listBridgeChannels(deps.db);
  const channelOf = new Map<string, BridgeChannel>(
    channels.map((c) => [`${String(c.botProfileId)}:${String(c.sourceGroupId)}`, c]),
  );

  for (const mapping of mappings) {
    if (!mapping.enabled) continue;
    if (!deps.isEnabledFor(mapping.botProfileId)) continue;
    report.mappingsConsidered += 1;
    try {
      for (let n = 0; n < AT_ONCE_PER_LOOK; n++) {
        const outcome = await inTurn(() => tickOneMapping(deps, port, mapping, channelOf));
        report.announcementsSent += outcome.announced;
        report.postsResolved += outcome.resolved;
        if (mapping.intervalMinutes !== AT_ONCE || outcome.announced === 0) break;
      }
    } catch (error) {
      // One mapping's failure must not silence the others. Logged with its
      // mapping, kept as the console's last error, and escalated: the bridge is
      // a plugin path and a member-visible absence (CCB-S3-023). The one shape
      // that stays quiet is the unknown-owner refusal, which is the normal state
      // of a boot's first minute and of a group the core has not listed yet.
      //
      // Through `describeChatError` (CCB-S5-018): everything this tick does - the send,
      // the in-place edit, the broadcast withdrawal - is an SDK command, so `.message`
      // here is very often the pointer string and not the fault. The unknown-owner test
      // below still works, because the describer returns a plain error's message
      // verbatim and `UnknownGroupOwnerError` is not an SDK error.
      const message = describeChatError(error);
      log.error(`bridge: mapping ${String(mapping.id)} failed this tick: ${message}`);
      noteBridgeError(`mapping ${String(mapping.id)}`, error);
      if (!message.includes('does not belong to any hosted bot')) {
        status.error(`Channel bridge: mapping ${String(mapping.id)} failed: ${message}`);
      }
    }
  }
  const archived = await archiveCarriedPosts(deps);
  for (const message of archived.failed) {
    log.error(`bridge: a carried post got no row for the stream: ${message}`);
    noteBridgeError('stream post', new Error(message));
    status.error(`Channel bridge: a carried post is missing from the streams: ${message}`);
  }
  return report;
}

/** One turn at a time: "Bring it now" and the minute's look must not send the same post twice. */
let turns: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = turns.then(work, work);
  turns = run.catch(() => undefined);
  return run;
}

/** What stands in the way of bringing something now, in words for the operator. */
export class NothingBroughtError extends Error {}

/**
 * "Bring it now", for one waiting post or for a whole pairing (CCB-S6-042). It is an ordinary turn
 * that does not wait: the same words, the same records, and it counts as one.
 */
export async function bringNow(deps: BridgeDeps, mappingId: number, postId: number | null): Promise<void> {
  const mapping = await getBridgeMapping(deps.db, mappingId);
  if (mapping === null) throw new NothingBroughtError('That channel no longer goes into that group.');
  if (!mapping.enabled) throw new NothingBroughtError('That group is switched off for this channel. Switch it on first.');
  if (!deps.isEnabledFor(mapping.botProfileId)) throw new NothingBroughtError('The Channel Bridge is switched off for this bot.');
  const port = deps.port();
  if (port === null) throw new NothingBroughtError('She is not running, so nothing can be sent now.');
  const channels = await listBridgeChannels(deps.db, mapping.botProfileId);
  const channelOf = new Map(channels.map((c) => [`${String(c.botProfileId)}:${String(c.sourceGroupId)}`, c]));
  if (postId !== null && (await getBridgePost(deps.db, postId))?.mediaState === 'pending') {
    throw new NothingBroughtError('Its file is still being fetched. It goes in with its file as soon as that is here.');
  }
  let brought = 0;
  do {
    const done = await inTurn(() => tickOneMapping(deps, port, mapping, channelOf, postId ?? 'pairing'));
    if (done.announced === 0) break;
    brought += 1;
  } while (postId === null && mapping.intervalMinutes === AT_ONCE && brought < AT_ONCE_PER_LOOK);
  if (brought === 0) throw new NothingBroughtError('Nothing is waiting there any more, so nothing was sent.');
  // The post gets its place in the streams with it, as after every look.
  await archiveCarriedPosts(deps);
}

/** A post from before the group was switched on, which was left out then (migration 102). */
export const leftOut = (m: BridgeMapping, p: { postedAt: Date }): boolean =>
  m.startsAfter !== null && p.postedAt.getTime() <= m.startsAfter.getTime();

/**
 * The posts one pairing still has to bring, each with how often THIS pairing announced it.
 *
 * The count on the post is one for all its pairings. That went unnoticed while a post was announced
 * three times, and with "once" the first of two groups would have used it up and the second never
 * heard the post (CCB-S6-042). With a single pairing the post's own count is the pairing's.
 */
export async function postsForPairing(
  db: Queryable,
  mapping: BridgeMapping,
  siblings: readonly BridgeMapping[],
): Promise<BridgePostRow[]> {
  const posts = (await pendingBridgePosts(db, mapping.botProfileId, mapping.sourceGroupId)).filter((p) => !leftOut(mapping, p));
  if (siblings.length === 0) return posts;
  const counts = await announcementsPerPairing(db, posts.map((p) => p.id));
  return posts
    .map((p) => ({ ...p, repeatsDone: counts.get(`${String(mapping.id)}:${String(p.id)}`) ?? 0 }))
    .filter((p) => p.repeatsDone < repeatsOf(mapping));
}

/**
 * Ends the posts that were left out here and that no other group is left for, each with its record: a
 * post that nothing will ever bring must not go on being counted as waiting.
 */
async function endLeftOut(db: Queryable, mapping: BridgeMapping, siblings: readonly BridgeMapping[], now: Date): Promise<void> {
  if (mapping.startsAfter === null) return;
  const out = (await pendingBridgePosts(db, mapping.botProfileId, mapping.sourceGroupId)).filter((p) => leftOut(mapping, p));
  if (out.length === 0) return;
  const counts = await announcementsPerPairing(db, out.map((p) => p.id));
  for (const p of out) {
    const wanted = siblings.some(
      (m) =>
        !leftOut(m, p) &&
        (counts.get(`${String(m.id)}:${String(p.id)}`) ?? 0) < repeatsOf(m) &&
        now.getTime() - p.postedAt.getTime() <= m.maxAgeHours * 3_600_000,
    );
    if (!wanted) await resolveBridgePost(db, p.id, p.repeatsDone > 0 ? 'completed' : 'left-out', p.repeatsDone === 0, mapping.id);
  }
}

/** Right after a group was switched on without them, so that no page goes on calling them waiting. */
export async function settleLeftOut(db: Queryable, mappingId: number): Promise<void> {
  await inTurn(async () => {
    const mapping = await getBridgeMapping(db, mappingId);
    if (mapping === null) return;
    const siblings = (await listBridgeMappings(db, mapping.botProfileId)).filter(
      (m) => m.id !== mapping.id && m.enabled && m.sourceGroupId === mapping.sourceGroupId,
    );
    await endLeftOut(db, mapping, siblings, new Date());
  });
}

/**
 * The posts from before that would go into a group as soon as it is switched on, newest first. What is
 * too old for it, was dismissed, or was left out already is none of them.
 */
export async function olderPosts(db: Queryable, mapping: BridgeMapping, now = new Date()): Promise<BridgePostRow[]> {
  const siblings = (await listBridgeMappings(db, mapping.botProfileId)).filter(
    (m) => m.id !== mapping.id && m.enabled && m.sourceGroupId === mapping.sourceGroupId,
  );
  return (await postsForPairing(db, mapping, siblings)).filter(
    (p) => p.dismissedAt === null && now.getTime() - p.postedAt.getTime() <= mapping.maxAgeHours * 3_600_000,
  );
}

async function tickOneMapping(
  deps: BridgeDeps,
  port: BridgeSendPort | null,
  mapping: BridgeMapping,
  channelOf: Map<string, BridgeChannel>,
  /** What the operator asked for: the pairing, or one post by its id. */
  asked: 'pairing' | number | null = null,
): Promise<{ announced: number; resolved: number }> {
  const now = nowOf(deps);
  const siblings = (await listBridgeMappings(deps.db, mapping.botProfileId)).filter(
    (m) => m.id !== mapping.id && m.enabled && m.sourceGroupId === mapping.sourceGroupId,
  );
  await endLeftOut(deps.db, mapping, siblings, now);
  const since = await memberMessagesSince(deps.db, mapping.destGroupId, mapping.lastSentAt);
  // A post waits for its file (CCB-S6-072). That ends by itself: the file arrives, it fails, its time
  // is over, or the program was stopped, and each of those is written on the post.
  const waiting = (await postsForPairing(deps.db, mapping, siblings)).filter((p) => p.mediaState !== 'pending');
  const posts = typeof asked === 'number' ? waiting.filter((p) => p.id === asked) : waiting;
  const plan = planTick(mapping, posts, now, since, asked === null ? null : asked === 'pairing' ? 'pairing' : 'post');

  for (const r of plan.resolutions) {
    // Too old for this pairing is not the end of the post while another one may still bring it.
    const post = posts.find((p) => p.id === r.postId);
    if (r.resolution === 'aged-out' && post && siblings.some((m) => !leftOut(m, post) && now.getTime() - post.postedAt.getTime() <= m.maxAgeHours * 3_600_000)) continue;
    const suppressed = r.suppressed && ((await getBridgePost(deps.db, r.postId))?.repeatsDone ?? 0) === 0;
    await resolveBridgePost(deps.db, r.postId, r.resolution, suppressed, mapping.id);
  }

  noteBridgeTick({
    at: now.getTime(),
    mappingId: mapping.id,
    due: plan.due,
    announced: plan.announce === null ? 0 : 1,
    resolved: plan.resolutions.length,
  });

  if (plan.announce === null) return { announced: 0, resolved: plan.resolutions.length };
  // Due with something to say and nothing to say it through: nothing is
  // hosting. The plan is NOT spent (last_sent_at does not move), so the same
  // announcement goes out on the first tick after the port returns.
  if (port === null) {
    log.debug(`bridge: mapping ${String(mapping.id)} is due and nothing is hosting; waiting.`);
    return { announced: 0, resolved: plan.resolutions.length };
  }

  const channel = channelOf.get(
    `${String(mapping.botProfileId)}:${String(mapping.sourceGroupId)}`,
  );
  const channelName = channel?.channelName ?? `channel ${String(mapping.sourceGroupId)}`;
  // The key this announcement is stamped with, computed ONCE for both the forward log's
  // structured origin and the archived message's own columns (CCB-S5-043, D-215). Every
  // post in one announcement comes from one mapping and therefore one channel, so a digest
  // has one origin. A channel record the tick could not find falls back to the same
  // profile-local form `channelKeyFor` would produce, so a stamped row is never keyless.
  const channelKey = channelKeyFor(
    channel?.link ?? null,
    mapping.botProfileId,
    mapping.sourceGroupId,
  );
  const lines = deps.linesFor(mapping.botProfileId);
  const { text, footLines } = composeAnnouncement(plan.announce, {
    attributionFor: (post) => lines.attributionFor(channelName, post.postedAt),
    remainderLine: (n) => lines.remainderLine(channelName, n),
  });

  // The featured post's stored file rides along; summarized posts send their
  // excerpts only (their file gets its turn if they reach the featured slot).
  const featured = await getBridgePost(deps.db, plan.announce.full.id);
  const file = featured?.mediaState === 'stored' ? featured.mediaPath : null;
  const there = file !== null && (await stat(file).catch(() => null)) !== null;
  const sent =
    file !== null && there && featured !== null
      ? await port.sendFile(mapping.destGroupId, file, text, featured.media)
      : await port.sendText(mapping.destGroupId, text);
  const without =
    file !== null && !there
      ? 'The file was fetched and is no longer on the disk.'
      : (sent.fileNote ?? whyWithoutFile('featured', featured?.mediaState ?? 'none', featured?.mediaError ?? null));
  if (without !== null) log.warn(`bridge: post ${String(plan.announce.full.id)} went into group ${String(mapping.destGroupId)} without its file. ${without}`);

  const messageId = await archiveOwnSend(deps, sent, text, footLines, lines.lang, {
    channelKey,
    channelName,
    postRef: plan.announce.full.sharedMsgId,
  });

  for (const post of [plan.announce.full, ...plan.announce.summarized]) {
    await recordBridgeForward(deps.db, {
      mappingId: mapping.id,
      postId: post.id,
      kind: post.id === plan.announce.full.id ? 'featured' : 'summarized',
      sentItemId: sent.itemId,
      sentSharedMsgId: sent.sharedMsgId,
      origin: buildOrigin({
        channelKey,
        channelName,
        postedAt: post.postedAt,
        sharedMsgId: post.sharedMsgId,
      }),
      messageId,
      ...(post.id === plan.announce.full.id
        ? { sentContent: sent.content, fileNote: without }
        : { fileNote: whyWithoutFile('summarized', waiting.find((p) => p.id === post.id)?.mediaState ?? 'none', null) }),
    });
  }

  const outcome = afterAnnouncement(mapping, plan.announce);
  const shown = [plan.announce.full, ...plan.announce.summarized];
  if (siblings.length === 0) await applyAnnouncementOutcome(deps.db, outcome);
  else {
    // The post is finished once every pairing of its channel has finished with it.
    const counts = await announcementsPerPairing(deps.db, outcome.map((o) => o.postId));
    await applyAnnouncementOutcome(
      deps.db,
      outcome.map((o) => {
        const of = (m: BridgeMapping): number => counts.get(`${String(m.id)}:${String(o.postId)}`) ?? 0;
        return {
          postId: o.postId,
          repeatsDone: [mapping, ...siblings].reduce((n, m) => n + of(m), 0),
          completed: o.completed && siblings.every((m) => of(m) >= repeatsOf(m) || shown.some((p) => p.id === o.postId && leftOut(m, p))),
        };
      }),
    );
  }
  await setMappingLastSent(deps.db, mapping.id, now);
  return { announced: 1, resolved: plan.resolutions.length };
}

/**
 * Her side of the forward, archived like every other message she sends, under
 * the 'bridge' category (excluded from publication by default; migration 057).
 *
 * Non-blocking on purpose, the withBotCapture rule: a message that went out
 * must not be lost to the archive failing, and a message that failed to go out
 * never reaches this function.
 */
async function archiveOwnSend(
  deps: BridgeDeps,
  sent: BridgeSentMessage,
  text: string,
  footLines: readonly number[],
  lang: string,
  /**
   * The channel this announcement came from (CCB-S5-043, D-215). Written in the SAME
   * statement as the message, because the forward log it used to live on is cascaded by a
   * console action and a published item must not be able to lose its provenance.
   */
  origin: { channelKey: string; channelName: string; postRef: string },
): Promise<number | null> {
  if (sent.raw === null) return null;
  try {
    const item = parseSentGroupItem(sent.raw);
    if (item === null) return null;
    return await insertBotMessage(deps.db, {
      groupId: item.groupId,
      groupMsgId: item.itemId,
      sharedMsgId: item.sharedMsgId,
      senderMemberId: item.memberId,
      senderDisplayName: item.displayName,
      sentAt: item.sentAt,
      text,
      category: 'bridge',
      lang,
      // No member is ever named by the bridge (the content is a channel's and
      // the attribution names a channel), so the searchable text is the text.
      searchBody: text,
      mentions: [],
      bridgeChannelKey: origin.channelKey,
      bridgeChannelName: origin.channelName,
      channelPostRef: origin.postRef,
      footLines,
      rawJson: sent.raw,
    });
  } catch (error) {
    log.warn(
      `bridge: archiving her own announcement failed (${
        error instanceof Error ? error.message : String(error)
      }); the announcement itself went out.`,
    );
    return null;
  }
}

/* ── propagation: edits and withdrawals ───────────────────────────────────── */

/**
 * A source edit or deletion reaches every live copy (CCB-S5-032, Part 4).
 *
 * THE COPY FOLLOWS IN PLACE for an edit, rather than a correction being posted,
 * because the copy is the APPLICATION'S utterance rather than a member's: one
 * authoritative copy per group keeps the group's record matching the channel's,
 * SimpleX clients mark edited messages natively so the change is visible, and a
 * correction post would double the announcement volume the cadence exists to
 * bound. A deletion deletes FOR EVERYONE (broadcast), because a withdrawn
 * announcement surviving in the group is the failure with consequences.
 *
 * A digest complicates both, and the answer is RECOMPOSITION: the sent message
 * is rebuilt from the current state of every post standing in it. An edited
 * post's new text replaces the old; a withdrawn post's block disappears; a
 * message left holding nothing is deleted outright. The digest's remainder line
 * is not reproduced (its count described a moment that has passed).
 */
export async function propagateForPost(
  deps: BridgeDeps,
  postId: number,
  action: 'edit' | 'withdraw',
): Promise<{ updated: number; deleted: number }> {
  const port = deps.port();
  if (port === null) {
    // Retryable by the caller (the queue job throws to get its backoff): a
    // withdrawal that waits for the core beats one that silently never happens.
    throw new Error('bridge: nothing is hosting, so propagation must wait.');
  }

  const out = { updated: 0, deleted: 0 };
  const forwards = await liveForwardsForPost(deps.db, postId);
  const mappings = new Map((await listBridgeMappings(deps.db)).map((m) => [m.id, m]));
  const channels = await listBridgeChannels(deps.db);
  const channelOf = new Map(
    channels.map((c) => [`${String(c.botProfileId)}:${String(c.sourceGroupId)}`, c]),
  );

  for (const fwd of forwards) {
    const mapping = mappings.get(fwd.mappingId);
    if (mapping === undefined || fwd.sentItemId === null) continue;
    const standing = await postsInSentMessage(deps.db, fwd.mappingId, fwd.sentItemId);
    const alive = standing.filter((p) => p.deletedAt === null);

    if (alive.length === 0) {
      await port.deleteBroadcast(mapping.destGroupId, [fwd.sentItemId]);
      // The archive holds the announcement too, and nothing else tells it (CCB-S6-038).
      await markDeleted(deps.db, mapping.destGroupId, [fwd.sentItemId]);
      for (const p of standing) {
        await recordBridgeForward(deps.db, {
          mappingId: fwd.mappingId,
          postId: p.id,
          kind: 'withdrawal',
          sentItemId: fwd.sentItemId,
          sentSharedMsgId: fwd.sentSharedMsgId,
          origin: fwd.origin,
          messageId: null,
        });
      }
      out.deleted += 1;
      continue;
    }

    const channel = channelOf.get(
      `${String(mapping.botProfileId)}:${String(mapping.sourceGroupId)}`,
    );
    const channelName = channel?.channelName ?? `channel ${String(mapping.sourceGroupId)}`;
    const lines = deps.linesFor(mapping.botProfileId);
    const newestFirst = [...alive].sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime());
    const full = newestFirst[0] as PendingPost;
    const rest = newestFirst.slice(1).sort((a, b) => a.postedAt.getTime() - b.postedAt.getTime());
    const { text, footLines } = composeAnnouncement(
      { full, summarized: rest, remainder: 0 },
      {
        attributionFor: (post) => lines.attributionFor(channelName, post.postedAt),
        remainderLine: (n) => lines.remainderLine(channelName, n),
      },
    );
    await port.updateText(mapping.destGroupId, fwd.sentItemId, text, await sentContentOf(deps.db, fwd.mappingId, fwd.sentItemId));
    await rewriteAnnouncement(deps.db, mapping.destGroupId, fwd.sentItemId, text, footLines);
    await recordBridgeForward(deps.db, {
      mappingId: fwd.mappingId,
      postId,
      kind: action === 'withdraw' ? 'withdrawal' : 'edit',
      sentItemId: fwd.sentItemId,
      sentSharedMsgId: fwd.sentSharedMsgId,
      origin: fwd.origin,
      messageId: null,
    });
    out.updated += 1;
  }
  return out;
}

/** Re-exported for the console. */
export { bridgeForwardLog };
