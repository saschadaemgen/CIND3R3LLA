/**
 * Publishing, Archive, Rooms and bots (CCB-S5-033, D-190; its place and look CCB-S6-035).
 *
 * Which bot records which room, and the one control that changes it.
 *
 * ── WHY ASSIGNING IS A WARNING AND NOT A REFUSAL ─────────────────────────────
 *
 * Giving capture to a second bot in a room that already has one is not an error - it is a
 * reasonable thing to want, and the operator may well be moving it deliberately. Refusing
 * silently would be wrong; allowing it silently is how the archive came to hold two of
 * everything. So the page says what will happen, says that switching is possible, and asks.
 *
 * ── AND WHY SWITCHING IS ONE ACTION ──────────────────────────────────────────
 *
 * Not "turn one off, then turn the other on". Between those two steps the room captures
 * NOTHING and nobody is told, and a crash in the gap leaves it that way. `assignCapture`
 * clears the room's other records and writes the new one in a single transaction.
 */

import type { FastifyInstance } from 'fastify';
import type { ViewContext } from '../server.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import { factList, flash, fmtDate, notice, pageHead, row, section, slug, table, tag, symbolFor } from './ui.js';
import { captureRoomState } from '../../capture/room-service.js';
import { deleteBridgeChannel } from '../../plugins/channel-bridge/store.js';
import {
  assignCapture,
  clearCaptureAssignments,
  listCaptureAssignments,
} from '../../db/capture-assignments.js';
import { clearEndedRoomRecord, leaveRoom } from '../../bot/runtime/admin-actions.js';
import { describeChatError } from '../../bot/runtime/chat-error.js';
import { listMembershipChanges, recordMembershipChange } from '../../db/group-memberships.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { runtimeAdminAvailable } from '../../bot/runtime/admin-actions.js';
import { writeAudit } from '../../db/audit.js';
import { log } from '../../log.js';

function bodyStr(body: unknown, key: string): string {
  const v = (body as Record<string, unknown> | null)?.[key];
  return typeof v === 'string' ? v : '';
}

function bodyInt(body: unknown, key: string): number | null {
  const v = (body as Record<string, unknown> | null)?.[key];
  const raw = typeof v === 'string' ? v.trim() : '';
  if (raw === '') return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

/** Where this page is read. Its forms still post to `/capture/...`. */
const ROOMS = '/publishing/archive/rooms';

/** A room's address within the page. */
function roomAnchor(roomKey: string): string {
  return `room-${slug(roomKey)}`;
}

/** The address of the room a record belongs to, with its `#`, or nothing when it is in none. */
function anchorOfRecord(botProfileId: number, groupId: number): string {
  const room = captureRoomState().rooms.find((r) =>
    r.records.some((rec) => rec.botProfileId === botProfileId && rec.groupId === groupId),
  );
  return room ? `#${roomAnchor(room.key)}` : '';
}

export function registerCapturePage(app: FastifyInstance, ctx: ViewContext): void {
  const { db } = ctx;

  app.get<{
    Querystring: {
      saved?: string;
      error?: string;
      confirm?: string;
      to?: string;
      leaving?: string;
      bot?: string;
      mode?: string;
    };
  }>(ROOMS, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const { rooms, decisions } = captureRoomState();
    const profiles = await listBotOnboardingProfiles(db);
    const assignments = await listCaptureAssignments(db);
    const history = await listMembershipChanges(db, 25);

    const nameOf = (botProfileId: number | null): string =>
      botProfileId === null
        ? 'nobody'
        : (profiles.find((p) => p.id === botProfileId)?.displayName ?? `bot ${String(botProfileId)}`);

    /** The confirmation the operator is being asked for, if any. */
    const pending = req.query.confirm ?? '';
    const switchTo = bodyIntFromQuery(req.query);
    /** The record a leave/clear confirmation is about, if any. */
    const leaving = req.query.leaving ? Number.parseInt(req.query.leaving, 10) : null;
    const leavingBot = req.query.bot ? Number.parseInt(req.query.bot, 10) : null;

    const shown = decisions.filter((d) => rooms.some((r) => r.key === d.roomKey));
    const recorded = shown.filter((d) => d.botProfileId !== null).length;
    const undecided = shown.filter((d) => d.conflict).length;

    const overview = section({
      title: 'Who records what',
      id: 'overview',
      purpose: html`One bot records a room; every other bot in it is still there and still answers. A bot
        may record once the ability "Archive capture" is on for it, under
        <a href="/abilities">All abilities</a>. Here you say which of them does, room by room. So "on for
        both" and "only one records it" are both true in a room two bots share.`,
      scope: 'all',
      body: html`<div class="cb">
        ${factList([
          ['Rooms known', String(shown.length)],
          ['Recorded', `${String(recorded)} of ${String(shown.length)}`],
          [
            'Waiting for your choice',
            undecided > 0
              ? html`<span class="pb-amber"
                  >${String(undecided)}: more than one bot could record, and one was chosen for now</span
                >`
              : 'None',
          ],
        ])}
        <p class="mut sm pb-note">
          A room is one real group. The chat core can list it more than once: once for each bot in it, and
          once more for a membership that ended. So the bots are grouped by the members they share, not by
          name, and the name shown is the group's own. "Local number" is what the chat core calls the room
          for that one bot; it changes when the bot joins again.
        </p>
        <p class="mut sm pb-note">
          "Leave" takes the bot out of the room and asks you first. "Clear record" removes what is left of a
          membership that already ended. The archive is untouched by both.
        </p>
      </div>`,
    });

    const roomSections = shown.map((d) => {
      const room = rooms.find((r) => r.key === d.roomKey);
      if (room === undefined) return html``;
      const eligible = room.records.filter((r) => r.active);
      const hasAssignment = assignments.some((a) =>
        room.records.some((r) => r.botProfileId === a.botProfileId && r.groupId === a.groupId),
      );
      const state =
        d.botProfileId === null
          ? 'Recorded by nobody. Nothing said here is stored, so nothing from here can be published.'
          : d.how === 'assigned'
            ? `Recorded by ${nameOf(d.botProfileId)}. You chose this.`
            : d.how === 'elected'
              ? `Recorded by ${nameOf(d.botProfileId)}, chosen automatically.`
              : `Recorded by ${nameOf(d.botProfileId)}, the only bot here that can.`;

      const leavingRecord =
        leaving === null ? undefined : room.records.find((r) => r.groupId === leaving && r.botProfileId === leavingBot);

      const leaveConfirm =
        leavingRecord === undefined
          ? ''
          : html`<div class="pb-confirm" data-confirming="leave">
              <p class="pb-strong">
                ${leavingRecord.current
                  ? `Leave "${room.displayName}" as ${nameOf(leavingRecord.botProfileId)}?`
                  : `Clear the leftover record for "${room.displayName}"?`}
              </p>
              <p>
                ${leavingRecord.current
                  ? `The group is told. Rejoining needs a fresh link. Everything already archived from this room
                     stays: the messages remain, stay published if their sender consented, and stay searchable.
                     Leaving stops new messages arriving; it does not retract the old ones.`
                  : `This membership is already over; only the local row goes. The archive is untouched.`}
              </p>
              <form method="post" action="/capture/leave" class="pb-acts">
                <input type="hidden" name="_csrf" value="${csrf}" />
                <input type="hidden" name="botProfileId" value="${String(leavingRecord.botProfileId)}" />
                <input type="hidden" name="groupId" value="${String(leavingRecord.groupId)}" />
                <input type="hidden" name="mode" value="${leavingRecord.current ? 'leave' : 'clear'}" />
                <input type="hidden" name="confirmed" value="yes" />
                <button type="submit" class="bt b3">${symbolFor(leavingRecord.current ? 'Leave' : 'Clear')}${leavingRecord.current ? 'Yes, leave it' : 'Yes, clear it'}</button>
                <a href="${ROOMS}#${roomAnchor(room.key)}" class="bt b2">Cancel</a>
              </form>
            </div>`;

      const switchConfirm =
        pending === d.roomKey
          ? html`<div class="pb-confirm" data-confirming="switch">
              <p class="pb-strong">Switch recording to ${nameOf(switchTo)}?</p>
              <p>
                ${nameOf(d.botProfileId)} stops recording this room and ${nameOf(switchTo)} starts, in one step,
                so nothing is recorded twice and nothing is missed in between.
              </p>
              <p class="mut">
                What this does not change: everything already archived stays exactly as it is, and consent is
                unaffected. A member who opted in stays opted in, because consent is recorded per member and
                not per bot or per room. What it does change: messages from now on are recorded by the new bot.
              </p>
              <form method="post" action="/capture/assign" class="pb-acts">
                <input type="hidden" name="_csrf" value="${csrf}" />
                <input type="hidden" name="roomKey" value="${d.roomKey}" />
                <input type="hidden" name="botProfileId" value="${String(switchTo ?? '')}" />
                <input type="hidden" name="confirmed" value="yes" />
                <button type="submit" class="bt b1">Yes, switch it</button>
                <a href="${ROOMS}#${roomAnchor(room.key)}" class="bt b2">Cancel</a>
              </form>
            </div>`
          : '';

      const chooser: SafeHtml =
        eligible.length === 0
          ? html``
          : html`<form method="post" action="/capture/assign" class="pb-inline">
              <input type="hidden" name="_csrf" value="${csrf}" />
              <input type="hidden" name="roomKey" value="${d.roomKey}" />
              <span class="fw"
                ><select name="botProfileId" class="fd" aria-label="Record ${room.displayName} with">
                  ${eligible.map(
                    (r) =>
                      html`<option value="${String(r.botProfileId)}" ${r.botProfileId === d.botProfileId ? raw('selected') : ''}>
                        ${nameOf(r.botProfileId)}
                      </option>`,
                  )}
                </select></span
              >
              <button type="submit" class="bt b1">${symbolFor('Set')}Set</button>
              ${hasAssignment
                ? html`<button type="submit" formaction="/capture/clear" class="bt b2">Let it choose automatically</button>`
                : ''}
            </form>`;

      const choose =
        pending === d.roomKey
          ? null
          : row({
              label: 'Record this room with',
              id: `${roomAnchor(room.key)}-with`,
              hint:
                'The bot you choose starts and the other stops in one step, so nothing is recorded twice and nothing is missed. Changing it asks you first.',
              ...(eligible.length === 0
                ? {
                    blocked:
                      'No bot is a member of this room any more, so nobody can record it. A bot has to join it first.',
                  }
                : { control: chooser, free: true }),
              ...(d.conflict
                ? {
                    warn: `More than one bot could record this room. ${nameOf(d.botProfileId)} does it for now, chosen automatically because nobody has decided, so the archive keeps one copy and not two. Choose here to make it deliberate.`,
                  }
                : {}),
            });

      const recordRows = table(
        ['Bot', 'Local number', 'Membership', 'Records this room', ''],
        room.records.map(
          (rec) => html`<tr>
            <td class="pb-strong" data-l="Bot">${nameOf(rec.botProfileId)}</td>
            <td class="mut" data-l="Local number">${String(rec.groupId)}</td>
            <td data-l="Membership">${rec.current ? tag('member', 'on') : tag('ended', 'off')}</td>
            <td data-l="Records this room">
              ${/*
                `active`, NOT `current`, and deliberately (D-190/D-203): this
                column is the CAPTURE question, which fails OPEN so a status
                the SDK adds later cannot silently stop an archive. Every
                other cell in this row is the MEMBERSHIP question and uses
                `current`, which fails closed. Do not unify them.
              */ ''}
              ${rec.active && rec.botProfileId === d.botProfileId && rec.groupId === d.groupId
                ? tag('yes', 'on')
                : html`<span class="mut">no</span>`}
            </td>
            <td>
              ${leavingRecord === rec
                ? html`<span class="mut sm">Asked above</span>`
                : html`<form method="post" action="/capture/leave" class="admin-action-form">
                    <input type="hidden" name="_csrf" value="${csrf}" />
                    <input type="hidden" name="botProfileId" value="${String(rec.botProfileId)}" />
                    <input type="hidden" name="groupId" value="${String(rec.groupId)}" />
                    <input type="hidden" name="mode" value="${rec.current ? 'leave' : 'clear'}" />
                    <button type="submit" class="bt bt-s b3">${symbolFor(rec.current ? 'Leave' : 'Clear')}${rec.current ? 'Leave' : 'Clear record'}</button>
                  </form>`}
            </td>
          </tr>`,
        ),
        560,
      );

      return section({
        title: room.displayName,
        id: roomAnchor(room.key),
        purpose: state,
        scope: 'This room',
        aside:
          d.botProfileId === null
            ? tag('recorded by nobody', 'off')
            : d.conflict
              ? tag(`recorded by ${nameOf(d.botProfileId)}, not decided`, 'warn')
              : tag(`recorded by ${nameOf(d.botProfileId)}`, 'on'),
        rows: [choose],
        body: html`${switchConfirm}${leaveConfirm}<div class="pb-cards">${recordRows}</div>`,
      });
    });

    const membership = section({
      title: 'Membership history',
      id: 'history',
      purpose: 'When a bot joined or left a room, and how. The 25 newest entries.',
      scope: 'all',
      body:
        history.length === 0
          ? html`<div class="cb mut">Nothing recorded yet.</div>`
          : table(
              ['When', 'Bot', 'What', 'Room', 'How'],
              history.map(
                (h) => html`<tr>
                  <td class="mut pb-nowrap">${fmtDate(h.at.toISOString())}</td>
                  <td>${nameOf(h.botProfileId)}</td>
                  <td>${h.change === 'joined' ? tag('joined', 'on') : tag('left', 'off')}</td>
                  <td>${h.groupName}</td>
                  <td class="mut">${h.how}</td>
                </tr>`,
              ),
              560,
            ),
    });

    reply.type('text/html');
    return page({
      title: 'Rooms and bots',
      active: 'publishing:archive',
      csrfToken: csrf,
      body: html`
        ${pageHead('publishing:archive', { tab: 'rooms' })} ${flash(req.query)}
        ${!runtimeAdminAvailable()
          ? notice(
              'plain',
              'She is not running',
              'The rooms below are whatever was last read. Start her to see the current membership.',
            )
          : ''}
        ${overview}
        ${shown.length === 0
          ? section({
              title: 'Rooms',
              id: 'rooms',
              scope: 'all',
              purpose: 'No room is known yet. A room appears here once a bot has joined a group.',
            })
          : roomSections}
        ${membership}
      `,
    });
  });

  /* ── actions ──────────────────────────────────────────────────────────────── */

  app.post<{ Body: Record<string, unknown> }>('/capture/assign', async (req, reply) => {
    const roomKey = bodyStr(req.body, 'roomKey');
    const botProfileId = bodyInt(req.body, 'botProfileId');
    const confirmed = req.body['confirmed'] === 'yes';
    const { rooms, decisions } = captureRoomState();
    const room = rooms.find((r) => r.key === roomKey);
    const decision = decisions.find((d) => d.roomKey === roomKey);
    if (room === undefined || decision === undefined || botProfileId === null) {
      return reply.redirect(`${ROOMS}?error=No+such+room.`);
    }

    // THE WARNING. Assigning to a bot that is not the current capturer, in a room that
    // already has one, asks first and says what switching does.
    const alreadyCaptured = decision.botProfileId !== null;
    const changing = decision.botProfileId !== botProfileId;
    if (alreadyCaptured && changing && !confirmed) {
      return reply.redirect(
        `${ROOMS}?confirm=${encodeURIComponent(roomKey)}&to=${String(botProfileId)}#${roomAnchor(roomKey)}`,
      );
    }

    const record = room.records.find((r) => r.botProfileId === botProfileId && r.active);
    if (record === undefined) {
      return reply.redirect(
        `${ROOMS}?error=${encodeURIComponent('That bot is not currently a member of that room.')}`,
      );
    }

    // ONE ACTION: the room's other records are cleared and this one written together.
    await assignCapture(
      db,
      { botProfileId, groupId: record.groupId },
      room.records.map((r) => ({ botProfileId: r.botProfileId, groupId: r.groupId })),
      req.session?.username ?? 'unknown',
    );
    await writeAudit(db, req.session?.username ?? 'unknown', 'capture.assign', `room:${roomKey}`, {
      botProfileId,
      groupId: record.groupId,
    });
    log.info('capture: the operator assigned a room', {
      room: room.displayName,
      botProfileId,
      groupId: record.groupId,
    });
    return reply.redirect(`${ROOMS}?saved=1`);
  });

  /**
   * Leave a room, or clear the record of one already left.
   *
   * Two operations, not one button with a mode. Leaving ANNOUNCES a departure and is
   * irreversible from the product's side; clearing removes a local row for a membership that
   * is already over. `clearEndedRoomRecord` refuses while the membership is current, because
   * deleting the record of a group the bot is still in would leave it there with nothing here
   * to show it and no way out.
   */
  app.post<{ Body: Record<string, unknown> }>('/capture/leave', async (req, reply) => {
    const botProfileId = bodyInt(req.body, 'botProfileId');
    const groupId = bodyInt(req.body, 'groupId');
    const mode = bodyStr(req.body, 'mode') === 'clear' ? 'clear' : 'leave';
    if (botProfileId === null || groupId === null) {
      return reply.redirect(`${ROOMS}?error=Pick+a+room+first.`);
    }
    // Named confirmation. Leaving is not undoable from here: rejoining needs a link the bot
    // does not keep.
    if (bodyStr(req.body, 'confirmed') !== 'yes') {
      return reply.redirect(
        `${ROOMS}?leaving=${String(groupId)}&bot=${String(botProfileId)}&mode=${mode}${anchorOfRecord(botProfileId, groupId)}`,
      );
    }
    try {
      const record =
        mode === 'clear'
          ? await clearEndedRoomRecord(botProfileId, groupId)
          : await leaveRoom(botProfileId, groupId);
      // ── CLEARING REACHES BOTH LISTS (CCB-S5-040, D-204) ────────────────────
      //
      // The core forgot the group and the bridge did not, so its channel list went on
      // offering `CIND3R3LLA News` TWICE - the dead group 7 beside the live group 9 - and the
      // operator picked the dead one as a mapping source and waited for posts that could
      // never arrive. Same shape as everything else today: one surface acting, another still
      // describing the world as it was.
      const forgotten =
        mode === 'clear' ? await deleteBridgeChannel(db, botProfileId, groupId) : null;
      if (forgotten !== null && forgotten.channels > 0) {
        log.info('capture console: the bridge forgot a channel whose record was cleared', {
          botProfileId,
          groupId,
          mappingsRemoved: forgotten.mappings,
          pendingPostsRemoved: forgotten.posts,
        });
      }
      await writeAudit(
        db,
        req.session?.username ?? 'unknown',
        mode === 'clear' ? 'capture.record.clear' : 'capture.room.leave',
        `group:${String(groupId)}`,
        { botProfileId, room: record.displayName },
      );
      if (mode === 'leave') {
        // The history the operator had none of: which bot, which room, when, how.
        await recordMembershipChange(db, {
          botProfileId,
          simplexUserId: 0,
          groupId,
          groupName: record.displayName,
          change: 'left',
          how: 'console',
        });
      }
      return reply.redirect(`${ROOMS}?saved=1`);
    } catch (err) {
      const message = describeChatError(err);
      log.error(`capture console: ${mode} failed`, { botProfileId, groupId, error: message });
      return reply.redirect(`${ROOMS}?error=${encodeURIComponent(message)}`);
    }
  });

  app.post<{ Body: Record<string, unknown> }>('/capture/clear', async (req, reply) => {
    const roomKey = bodyStr(req.body, 'roomKey');
    const { rooms } = captureRoomState();
    const room = rooms.find((r) => r.key === roomKey);
    if (room === undefined) return reply.redirect(`${ROOMS}?error=No+such+room.`);
    await clearCaptureAssignments(
      db,
      room.records.map((r) => ({ botProfileId: r.botProfileId, groupId: r.groupId })),
    );
    await writeAudit(db, req.session?.username ?? 'unknown', 'capture.clear', `room:${roomKey}`, {});
    return reply.redirect(`${ROOMS}?saved=1`);
  });
}

/** The bot the pending confirmation is about, carried on the querystring. */
function bodyIntFromQuery(q: { to?: string } & Record<string, unknown>): number | null {
  const raw = typeof q.to === 'string' ? q.to.trim() : '';
  if (raw === '') return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}
