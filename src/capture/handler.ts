/**
 * Wires the SimpleX `newChatItems` (and edit/deletion) events into Cinderella's
 * capture pipeline: parse each item, drop non-group / non-message items,
 * optionally scope to a single group, hand the message to the caller's hooks,
 * and (non-blocking) receive any attached file.
 *
 * The hooks let each stage plug in its own behaviour without changing this
 * wiring: Stage 1 logs, Stage 2 persists, etc.
 */

import { knownReaction, type MemberReaction } from '../db/reactions.js';
import type { Config } from '../config.js';
import { log } from '../log.js';
import { pulse } from '../live/pulse.js';
import { status } from '../web/status.js';
import type { FileReceiver, ReceivedFile } from '../bot/files.js';
import type { ChatEventSource } from '../bot/runtime/events.js';
import { parseConsentCommand, type ConsentCommand } from '../consent/commands.js';
import type { CapturedMessage } from './message.js';
import { isPublicGroupChat, parseGroupMessage } from '../bot/parse.js';

/**
 * What capture needs from whatever is hosting the bot.
 *
 * Two things only: somewhere to subscribe, and a file receiver. Deliberately NOT
 * `BotHandle`, which carries the whole `ChatApi`: the multi-profile runtime feeds these
 * handlers from its own router instead of from the SDK's subscriber table (CCB-S4-021,
 * `src/bot/runtime/events.ts`), so that each profile's handlers see only that profile's
 * events. `BotHandle` still satisfies this, so the pre-runtime path is unchanged.
 */
export interface CaptureHost {
  chat: ChatEventSource;
  fileReceiver: Pick<FileReceiver, 'receive'>;
}

export interface CaptureHooks {
  /** Called for every captured group message (before any file is received). */
  onMessage: (msg: CapturedMessage) => Promise<void> | void;
  /** Called once an attached file finishes downloading. */
  onFileReceived?: (msg: CapturedMessage, file: ReceivedFile) => Promise<void> | void;
  /** Called if an attached file fails to download (timeout, XFTP error, …). */
  onFileFailed?: (msg: CapturedMessage, error: Error) => Promise<void> | void;
  /**
   * Called for a recognised consent command instead of onMessage. The command IS
   * persisted, deliberately, under the `consent` category, which ships excluded from
   * publication: capturing it and then excluding it is what makes the operator's category
   * switch mean something. (This doc said "not persisted" directly above the code that
   * persists; corrected under CCB-S5-063.)
   */
  onCommand?: (msg: CapturedMessage, command: ConsentCommand) => Promise<void> | void;
  /**
   * Natural-language interaction (CCB-S3-002). Called for every non-command
   * message BEFORE persistence. Returning true means the message was spoken to
   * Cinderella rather than to the group — a control message, so it is not
   * archived. Returning false means ordinary content: persist as usual.
   */
  onInteraction?: (msg: CapturedMessage) => Promise<boolean>;
  /**
   * Called after {@link onInteraction} handled a message, so the archive can
   * record WHAT KIND of instruction it was (CCB-S3-009). The message has already
   * been persisted by then.
   */
  onInstruction?: (msg: CapturedMessage, category?: string) => Promise<void> | void;
  /**
   * Side-effect-free "was this addressed to the bot?" test, used on EDITS. An
   * edit must not re-run the dialogue, but an instruction aimed at the bot must
   * not be archived either.
   */
  isAddressed?: (msg: CapturedMessage) => boolean;
  /** Called when messages are deleted in-group (by SimpleX group_msg_id). */
  onDeleted?: (groupId: number, groupMsgIds: number[]) => Promise<void> | void;
  /** The reaction totals of a group message changed. Totals only: never who (CCB-S6-011). */
  onReaction?: (reaction: MemberReaction) => Promise<void>;
  /** Might this message be part of a consent exchange? Asked before it is stored. */
  mayBeConsent?: (msg: CapturedMessage) => boolean;
  /**
   * Plainly about something serious, for its author or somebody close to them (CCB-S6-068, D-357)? Then it
   * is never public by itself. Asked of every message before it is stored, whoever it is said to.
   */
  isPrivate?: (msg: CapturedMessage) => boolean;
  /** A message that was stored already became one, by an edit. */
  onPrivate?: (msg: CapturedMessage) => Promise<void>;
  /** A held message turned out to be ordinary. */
  onRelease?: (msg: CapturedMessage) => Promise<void>;
  /** A member left the group or was removed. */
  onMemberGone?: (memberId: string) => Promise<void>;
}

export interface CaptureOptions {
  /**
   * Stable numeric group id to scope capture to. Preferred over GROUP_NAME
   * because the display name can be changed by a group admin (which would
   * otherwise silently stop capture). Resolved once at startup.
   */
  targetGroupId?: number | undefined;
  /**
   * Does THIS bot capture this group? (CCB-S5-033, D-190.)
   *
   * Asked per message rather than decided once here, because the answer changes while the
   * process runs: the conflict this exists for appeared when a second bot JOINED a room that
   * already had one, with nobody touching a setting. A registration-time decision would have
   * been correct at boot and wrong an hour later.
   *
   * Absent means capture, which is what every harness and the single-bot deployment want.
   */
  shouldCapture?: ((groupId: number) => boolean) | undefined;
}

async function receiveAndReport(
  msg: CapturedMessage,
  botHandle: CaptureHost,
  hooks: CaptureHooks,
): Promise<void> {
  if (!msg.file) return;
  try {
    const received = await botHandle.fileReceiver.receive(msg.file);
    await hooks.onFileReceived?.(msg, received);
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    try {
      if (hooks.onFileFailed) {
        await hooks.onFileFailed(msg, error);
      } else {
        log.warn(`File receipt failed for message ${msg.itemId}: ${error.message}`);
      }
    } catch (hookErr) {
      // Never let a failing failure-handler escape (it would reject the detached
      // promise and crash the process on unhandledRejection).
      log.error(
        `onFileFailed hook threw for item ${msg.itemId}: ${
          hookErr instanceof Error ? hookErr.message : String(hookErr)
        }`,
      );
    }
  }
}

async function runDeleted(hooks: CaptureHooks, groupId: number, ids: number[]): Promise<void> {
  if (ids.length === 0 || !hooks.onDeleted) return;
  try {
    await hooks.onDeleted(groupId, ids);
  } catch (err) {
    // A failed in-group deletion means content the member removed may STILL be on
    // the public archive (the row keeps group_deleted=FALSE). That is a breach of
    // the consent-first rule, so it must be loud, not a log line nobody reads, and
    // it must name WHICH messages so the operator can act (CCB-S3-023).
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`onDeleted hook failed for group ${groupId} (items ${ids.join(', ')}): ${msg}`);
    status.error(
      `In-group deletion NOT applied: group ${groupId}, message(s) ${ids.join(', ')} (${msg}). ` +
        `Those messages may still be published; re-check and remove them.`,
    );
  }
}

/**
 * Registers the capture handlers on the bot. Idempotent per BotHandle — call once.
 * Handles new messages (persist), edits, consent commands, and in-group deletions.
 */
export function registerCapture(
  botHandle: CaptureHost,
  cfg: Config,
  hooks: CaptureHooks,
  opts: CaptureOptions = {},
): void {
  /** Is this captured message in scope? Prefer the stable group id. */
  const inScope = (msg: CapturedMessage): boolean => {
    if (opts.targetGroupId != null) return msg.groupId === opts.targetGroupId;
    if (cfg.groupName) return msg.groupName === cfg.groupName;
    return true;
  };

  /**
   * A consent command is ONLY a plain-text message with no attachment.
   *
   * DELIBERATELY NOT GATED BY `slashCommands` (CCB-S3-031).
   *
   * It used to be, and the result was that `/unpublish` did nothing and said
   * nothing: no consent write, no reply, and the message archived as ordinary
   * content. A member who types `/unpublish` and sees no response reasonably
   * concludes it worked, and their content stays public. That is the worst failure
   * this product can have, produced by a setting whose label says nothing about
   * consent.
   *
   * The toggle exists so an operator can quieten shorthand in a busy group, which
   * is reasonable for prices and search. Withdrawing consent is not a convenience
   * feature, and an operator switching off shorthand did not intend to remove the
   * withdrawal route. So consent commands are exempt, and the admin copy says so.
   */
  const commandFor = (msg: CapturedMessage): ConsentCommand | null =>
    msg.type === 'text' && !msg.file ? parseConsentCommand(msg.text) : null;

  /**
   * Runs the interaction layer. A thrown hook must never take a message down
   * with it — on failure we fall back to treating the message as ordinary
   * content, which archives it rather than losing it.
   */
  /** null when she could not tell: a held message then stays held. */
  const interacted = async (msg: CapturedMessage): Promise<boolean | null> => {
    if (!hooks.onInteraction) return false;
    try {
      return await hooks.onInteraction(msg);
    } catch (err) {
      log.error(
        `onInteraction hook failed for item ${msg.itemId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  };

  const persist = async (msg: CapturedMessage): Promise<boolean> => {
    // ── THE ROOM RULE GATES THE ARCHIVE, NOT THE BOT (CCB-S5-033, D-190) ─────
    //
    // Here rather than in `inScope`, which was the first attempt and was wrong: `inScope`
    // guards the WHOLE handler, so gating there would have stopped this bot processing
    // `/publish` and `/unpublish` and stopped it answering at all. A bot that does not
    // capture a room still reads it, still replies in it, and still moderates it - it just
    // does not write the archive, because exactly one record per room does.
    //
    // Returning false is load-bearing: the caller uses it to decide whether to receive the
    // FILE, and a non-capturing bot must not pull bytes for a row it will not write. Two
    // bots capturing one room produced two rows AND two copies of every attachment.
    if (opts.shouldCapture && !opts.shouldCapture(msg.groupId)) return false;
    try {
      await hooks.onMessage(msg);
      return true;
    } catch (err) {
      log.error(
        `onMessage hook failed for item ${msg.itemId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  };

  // An edit overwrites the stored content, and does nothing else.
  const edited = async (msg: CapturedMessage): Promise<void> => {
    if (commandFor(msg)) return; // an edit does not (re)trigger a consent command
    // Nor does it re-open a dialogue — but a message addressed to her is still
    // not archive content, so it is dropped rather than persisted.
    if (hooks.isPrivate?.(msg)) {
      // First, so that the new words are not public for a moment.
      try {
        await hooks.onPrivate?.(msg);
      } catch (err) {
        status.error(`A changed message could not be kept out of the public stream: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (hooks.isAddressed?.(msg)) return;
    await persist(msg);
  };

  botHandle.chat.on('newChatItems', async ({ chatItems }) => {
    for (const aChatItem of chatItems) {
      const msg = parseGroupMessage(aChatItem);
      if (!msg || !inScope(msg)) continue;
      // Since core 7 an edit of an item she no longer holds (erased here, or past the core's
      // retention) arrives as a new item marked edited (CCB-S6-019). It is still an edit:
      // without this an edited old '/publish' would run again.
      if (aChatItem.chatItem.meta.itemEdited) {
        await edited(msg);
        continue;
      }
      pulse.arrived(msg.groupId, msg.sharedMsgId ?? null);

      // Consent commands are control messages for the CONSENT machinery; for the
      // ARCHIVE they persist like anything else, excluded by category (below).
      const command = commandFor(msg);
      if (command) {
        // Archived like anything else, under the `consent` category, which ships
        // EXCLUDED. Capturing it and then excluding it is what makes the
        // operator's switch mean something — dropping it at the door would leave
        // a setting with nothing behind it.
        msg.holdAs = 'consent';
        await persist(msg);
        try {
          await hooks.onInstruction?.(msg, 'consent');
        } catch (err) {
          // NOT best-effort-and-forget (CCB-S3-023): if this classification fails the
          // row keeps member_category NULL, which the publish view treats as
          // publishable — so a consent command that should ship EXCLUDED can leak
          // onto the public archive. Make the failure visible so the operator knows
          // to check that message.
          const emsg = err instanceof Error ? err.message : String(err);
          log.error(`onInstruction('consent') failed for item ${msg.itemId}: ${emsg}`);
          status.error(
            `Consent command ${msg.itemId} could not be categorised (${emsg}); it may not be ` +
              `excluded from the public archive. Check message ${msg.itemId}.`,
          );
        }
        if (hooks.onCommand) {
          try {
            await hooks.onCommand(msg, command);
          } catch (err) {
            log.error(
              `onCommand hook failed for item ${msg.itemId}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
        }
        continue;
      }

      // CCB-S3-009: a member's question is that member's message.
      //
      // This used to `continue` when she handled the message, so every question
      // asked of her was discarded and the public archive showed her answers with
      // nothing above them. Now the message is ALWAYS archived, and what kind of
      // instruction it was is recorded alongside it — publication is decided by
      // consent and by the category table, which is where that decision belongs.
      //
      // Persist runs FIRST so the row exists before she answers: her reply is
      // linked to it, and the pair publishes or withholds together.
      // A consent answer is never public, not even for the moment before she has read it.
      if (hooks.isPrivate?.(msg)) msg.holdAs = 'private';
      else if (hooks.mayBeConsent?.(msg)) msg.holdAs = 'pending';
      const persisted = await persist(msg);
      const handled = await interacted(msg);
      if (handled === false && msg.holdAs === 'pending' && persisted) {
        try {
          await hooks.onRelease?.(msg);
        } catch (err) {
          log.error(
            `Could not release item ${msg.itemId}; it stays out of the public stream: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
      if (handled) {
        try {
          await hooks.onInstruction?.(msg);
        } catch (err) {
          log.error(
            `onInstruction hook failed for item ${msg.itemId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
        continue;
      }

      // Only receive the file if the row exists — otherwise the media would be
      // moved into the store with no row to point at it (an orphan).
      if (persisted && msg.file) {
        void receiveAndReport(msg, botHandle, hooks);
      }
    }
  });

  // Edits: overwrite the stored content so pre-edit text is not left published.
  botHandle.chat.on('chatItemUpdated', async ({ chatItemUpdate }) => {
    const msg = parseGroupMessage(chatItemUpdate);
    if (!msg || !inScope(msg)) return;
    await edited(msg);
  });

  // Reactions (CCB-S6-013). Who reacted is passed on to one statement that stores a row only
  // for a member whose consent names reactions; nothing here logs them. Her own reactions and
  // a channel's arrive without a member and are not counted.
  botHandle.chat.on('chatItemReaction', async (ev) => {
    const { chatInfo, chatReaction } = ev.reaction;
    if (!isPublicGroupChat(chatInfo) || chatInfo.type !== 'group') return;
    if (chatReaction.chatDir.type !== 'groupRcv') return;
    const reaction = knownReaction(chatReaction.reaction);
    if (!reaction) return;
    const { groupId } = chatInfo.groupInfo;
    const itemId = chatReaction.chatItem.meta.itemId;
    try {
      await hooks.onReaction?.({
        groupId,
        groupMsgId: itemId,
        memberId: chatReaction.chatDir.groupMember.memberId,
        reaction,
        at: chatReaction.sentAt,
        added: ev.added,
        groupMemberId: chatReaction.chatDir.groupMember.groupMemberId,
        contactId: chatReaction.chatDir.groupMember.memberContactId,
      });
    } catch (err) {
      log.warn(
        `Could not record a reaction (group ${groupId}, item ${itemId}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  });

  // Leaving or being removed takes the member's reactions out of every count.
  const gone = async (memberId: string): Promise<void> => {
    try {
      await hooks.onMemberGone?.(memberId);
    } catch (err) {
      status.error(
        `A member left and their reactions could not be removed from the counts: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  };
  botHandle.chat.on('leftMember', (ev) => gone(ev.member.memberId));
  botHandle.chat.on('deletedMember', (ev) => gone(ev.deletedMember.memberId));

  // In-group deletions: mirror SimpleX's channel webpage — deleted messages are
  // never published. Not scoped by group name: markDeleted is keyed by
  // (group_id, group_msg_id) and is a no-op for uncaptured groups, so filtering
  // here would only risk dropping deletions after a group rename. Both events can
  // fire for one deletion; markDeleted is idempotent.
  botHandle.chat.on('groupChatItemsDeleted', async (ev) => {
    await runDeleted(hooks, ev.groupInfo.groupId, ev.chatItemIDs);
  });

  botHandle.chat.on('chatItemsDeleted', async (ev) => {
    // The timer of a group with disappearing messages took them out of the core (CCB-S6-072,
    // D-344). Nobody deleted anything: what is public stays until its author withdraws it. The core
    // says this about its own timer and about nothing else; a member's and a moderator's deletion
    // come without it, and anything that is not plainly the timer goes on as a deletion.
    if (ev.timed === true) return;
    const byGroup = new Map<number, number[]>();
    for (const deletion of ev.chatItemDeletions) {
      const aci = deletion.deletedChatItem;
      // CCB-S3-019: same gate as capture — a private support-scope deletion must
      // not be routed into archive bookkeeping (it never had a public row anyway).
      if (!isPublicGroupChat(aci.chatInfo)) continue;
      if (aci.chatInfo.type !== 'group') continue; // narrow (guaranteed above)
      const groupInfo = aci.chatInfo.groupInfo;
      const ids = byGroup.get(groupInfo.groupId) ?? [];
      ids.push(aci.chatItem.meta.itemId);
      byGroup.set(groupInfo.groupId, ids);
    }
    for (const [groupId, ids] of byGroup) {
      await runDeleted(hooks, groupId, ids);
    }
  });
}
