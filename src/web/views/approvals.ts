/**
 * Approvals (CCB-S6-023, D-284): what members asked to publish, waiting for the operator.
 *
 * THE OPERATOR CAN APPROVE, REFUSE AND TAKE AN APPROVAL BACK. There is no route here that
 * creates a request: nobody publishes for a member, not even he.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { field, fmtDate, notice, pageHead, row, section, table, tag, textLink, truncate, symbolFor } from './ui.js';
import { actionButton, mediaCell } from './messages.js';
import { getAdminMessage, type AdminMessage } from '../../db/admin-queries.js';
import { writeAudit } from '../../db/audit.js';
import {
  getRequest,
  listRequests,
  needsApproval,
  setNeedsApproval,
  withdrawApproval,
  withdrawReleaseById,
  type PublicationRequest,
} from '../../db/publication.js';
import { getSetting, setSetting } from '../../db/settings.js';
import { groupsOf } from '../panel/groups.js';
import { captureRoomState } from '../../capture/room-service.js';
import { decide } from '../../consent/approval.js';
import { NOTIFY_SETTING, type NotifyTarget } from '../../consent/approval-notices.js';
import { listOperatorCandidates } from '../../bot/runtime/admin-actions.js';
import { status } from '../status.js';
import { currentTerms } from '../../db/terms.js';

const HELD_SHOWN = 30;

const FLASH: Record<string, [string, 'ok' | 'warn']> = {
  approved: ['Approved. She tells the member.', 'ok'],
  refused: ['Refused. Nothing of it is public, and she tells the member.', 'ok'],
  gone: ['That request is no longer waiting: the member may have taken it back.', 'warn'],
  postgone: ['That post is no longer held, so there is nothing to approve. Refuse it instead.', 'warn'],
  oldterms: ['Not approved: the terms have changed since they asked. They have to ask again, with /publish. If you refuse this one you can tell them so.', 'warn'],
  withdrawn: ['Approval taken back. The posts are hidden.', 'ok'],
  group: ['Saved.', 'ok'],
  notify: ['Saved. She will write to you when somebody asks.', 'ok'],
  nonotify: ['Saved. Nobody is written to; only the line at the top of this panel shows new requests.', 'ok'],
};

/**
 * What a group is called, for a person.
 *
 * A request, a message and the approval switch all carry the bot's own NUMBER for a group, and
 * a number names nothing. The name comes from the room index first (what the chat core calls
 * the group now), then from the membership history (what it was called when a bot last joined
 * or left). The number stays behind the name, because it is what the switch is keyed on and
 * two records of one group have two of them.
 *
 * Where neither knows a name, that is said in words and never as a bare "group 7".
 */
interface GroupNames {
  /** `bot` narrows it where the record says which bot the number belongs to. */
  of(id: number, bot?: number | null): string;
  /** The name alone, or null where none is known. */
  nameOf(id: number, bot?: number | null): string | null;
  ids: number[];
}

async function groupNames(ctx: ViewContext): Promise<GroupNames> {
  const { rows } = await ctx.db.query<{ id: string | number; name: string | null }>(
    `SELECT g.id, (SELECT group_name FROM cinderella_bot_group_memberships x
                    WHERE x.group_id = g.id ORDER BY x.at DESC LIMIT 1) AS name
       FROM (SELECT DISTINCT group_id AS id FROM messages
             UNION SELECT group_id FROM cinderella_bot_group_memberships) g
      ORDER BY g.id`,
  );
  const history = new Map(rows.map((r) => [Number(r.id), r.name]));
  const { rooms } = captureRoomState();
  const nameOf = (id: number, bot?: number | null): string | null => {
    const holding = (narrow: boolean): string[] => [
      ...new Set(
        rooms
          .filter((room) =>
            room.records.some((rec) => rec.groupId === id && (!narrow || rec.botProfileId === bot)),
          )
          .map((room) => room.displayName),
      ),
    ];
    // The bot's own record first. Without one, every room that uses this number: two bots
    // can hold the same number for two different groups, and then both names are given.
    const named = bot !== null && bot !== undefined && holding(true).length > 0 ? holding(true) : holding(false);
    if (named.length > 0) return named.join(' or ');
    const was = history.get(id);
    return was !== null && was !== undefined && was !== '' ? was : null;
  };
  return {
    nameOf,
    of: (id, bot) => {
      const name = nameOf(id, bot);
      if (name !== null) return `${name} (group ${String(id)})`;
      // With no room read at all she is not running, and "left" would be a guess.
      return rooms.length > 0
        ? `a group she has left (group ${String(id)})`
        : `a group whose name is not known while she is not running (group ${String(id)})`;
    },
    ids: rows.map((r) => Number(r.id)),
  };
}

/** A group she is no longer in: what was set for it, and nothing to press. */
function leftGroup(g: { id: number; name: string; on: boolean }): SafeHtml {
  return row({
    label: g.name,
    id: `group-${String(g.id)}`,
    hint: `She is no longer in this group, so no request comes from it. Approval was ${g.on ? 'needed' : 'not needed'} there, and that stays as it was.`,
    control: tag('No longer in it', 'off'),
  });
}

/** What a member has agreed to already, as the consent record holds it. */
interface Standing {
  since: string;
  picture: boolean;
  reactions: boolean;
  /** `approved_by` as stored: an operator's name, or how it came about without one. */
  by: string | null;
}

/**
 * Why somebody who is approved already has a request waiting, as far as the records tell.
 * Where they do not tell, that is what it says.
 */
function whyAgain(r: PublicationRequest, has: Standing, postSentAt: string | null): string {
  const since = `Already approved, publishing since ${fmtDate(has.since)}.`;
  if (r.kind === 'single') {
    const older = postSentAt !== null && new Date(postSentAt).getTime() < new Date(has.since).getTime();
    return older
      ? `${since} That covers only what they wrote from then on. This post is older, so they asked for it by itself.${r.withName ? '' : ' They want it shown without their name.'}`
      : `${since} The record does not say why this one post was asked for by itself.${r.withName ? '' : ' They want it shown without their name.'}`;
  }
  const added = [
    ...(r.withPicture && !has.picture ? ['their profile picture'] : []),
    ...(r.withReactions && !has.reactions ? ['their reactions'] : []),
  ];
  if (added.length > 0) return `${since} New in this request: ${added.join(' and ')}.`;
  // The one other way the records explain: asked here, then agreed again where nobody decides.
  if (has.by === 'approval-off') {
    return `${since} That happened without you, through a group where approval is switched off. This request is still open from before.`;
  }
  return `${since} The record does not say what this request adds.`;
}

/** What a standing request would release: the member's posts since they asked. */
async function heldSince(ctx: ViewContext, r: PublicationRequest): Promise<AdminMessage[]> {
  const { rows } = await ctx.db.query<{ id: string | number }>(
    `SELECT id FROM messages
      WHERE sender_member_id = $1 AND sent_at >= $2 AND NOT is_bot AND NOT deleted
        AND NOT group_deleted AND content_swept_at IS NULL
        AND coalesce(member_category, '') NOT IN ('consent','confirmation','pending','private')
      ORDER BY sent_at DESC LIMIT ${HELD_SHOWN}`,
    [r.memberId, r.requestedAt],
  );
  const found = await Promise.all(rows.map((row) => getAdminMessage(ctx.db, Number(row.id))));
  return found.filter((m): m is AdminMessage => m !== null);
}

function post(m: AdminMessage): SafeHtml {
  return html`<li>
    ${m.type === 'text' || m.type === 'link' ? null : mediaCell(m)}
    <div class="pb-grow">
      <div class="pb-head">
        <span class="mut sm">${fmtDate(m.sentAt)}</span>
        ${tag(m.type)}
      </div>
      ${m.textBody ? html`<p class="pb-text">${truncate(m.textBody, 600)}</p>` : null}
    </div>
  </li>`;
}

/** One waiting request: who, where, when, what they agreed to, what it would release, and the decision. */
function requestBlock(
  r: PublicationRequest,
  group: string,
  posts: AdminMessage[],
  csrf: string,
  has: Standing | null,
  /** The version of the terms in force. */
  terms: number,
): SafeHtml {
  const over = r.termsVersion < terms;
  const agreed =
    r.kind === 'standing'
      ? ['words and media', 'name', ...(r.withPicture ? ['profile picture'] : []), ...(r.withReactions ? ['reactions'] : [])]
      : ['this one post and its media', ...(r.withName ? ['name'] : ['no name']), ...(r.withName && r.withPicture ? ['profile picture'] : [])];
  return html`<div class="pb-item" id="request-${String(r.id)}" data-request="${r.id}">
    <div class="pb-head">
      <span class="pb-name">${r.displayName}</span>
      ${tag(r.kind === 'standing' ? 'everything from now on' : 'one post', 'on')}
      <span class="mut">${group}, asked ${fmtDate(r.requestedAt)}</span>
    </div>
    <p class="pb-line"><span class="mut">Agreed to:</span> ${agreed.join(', ')}. Terms: version ${String(r.termsVersion)}.</p>
    ${over
      ? html`<p class="pb-line" data-old-terms>
          The terms have changed since they asked: version ${String(terms)} is in force. This request cannot be approved any more.
          They have to ask again, with /publish. If you refuse it, tell them so in the reason.
        </p>`
      : null}
    ${has
      ? html`<p class="pb-line" data-already>
          <span class="mut">Why again:</span> ${whyAgain(r, has, posts[0]?.sentAt ?? null)}
        </p>`
      : null}
    <p class="pb-sub">
      ${r.kind !== 'standing'
        ? 'The post. Public if you approve.'
        : has
          ? `Written since the request. What they wrote from ${fmtDate(has.since)} on does not wait for it: the member is approved.`
          : 'Written since the request. Public if you approve.'}
    </p>
    ${posts.length > 0
      ? html`<ul class="pb-posts">${posts.map(post)}</ul>`
      : html`<p class="pb-line mut">
          ${r.kind === 'standing' ? 'Nothing written since the request yet.' : 'This post is no longer held.'}
        </p>`}
    <div class="pb-decide">
      <form method="post" action="/approvals/${r.id}/approve">
        <input type="hidden" name="_csrf" value="${csrf}" />
        <button type="submit" class="bt b1" ${over ? html`disabled` : ''}>${symbolFor('Approve')}Approve</button>
      </form>
      <form method="post" action="/approvals/${r.id}/refuse" class="pb-refuse">
        <input type="hidden" name="_csrf" value="${csrf}" />
        <label>
          <span class="mut sm">Reason she passes on to the member, if you want to give one</span>
          <span class="fw"><input class="fd" type="text" name="reason" maxlength="300" /></span>
        </label>
        <button type="submit" class="bt b2">${symbolFor('Refuse')}Refuse</button>
      </form>
    </div>
  </div>`;
}

/** A table whose rows become blocks on a phone, so the decision stays under what it decides. */
function cards(t: SafeHtml): SafeHtml {
  return html`<div class="pb-cards">${t}</div>`;
}

export function registerApprovals(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { flash?: string; error?: string } }>('/publishing/approvals', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const groups = await groupNames(ctx);
    const groupOf = (id: number, bot?: number | null): string => groups.of(id, bot);

    const pending = await listRequests(ctx.db, { state: 'pending' });
    const terms = (await currentTerms(ctx.db)).version;
    // Read, never decided on: what each waiting member has agreed to and been approved for
    // already, so that a second request can say what is new about it.
    const { rows: standing } = await ctx.db.query<{
      member_id: string;
      opted_in_at: string;
      picture: boolean;
      reactions: boolean;
      approved_by: string | null;
    }>(
      `SELECT member_id, opted_in_at, approved_by,
              picture_consented_at IS NOT NULL   AS picture,
              reactions_consented_at IS NOT NULL AS reactions
         FROM consent
        WHERE member_id = ANY($1) AND revoked_at IS NULL AND approved_at IS NOT NULL`,
      [pending.map((r) => r.memberId)],
    );
    const standingOf = new Map(
      standing.map((c) => [c.member_id, { since: c.opted_in_at, picture: c.picture, reactions: c.reactions, by: c.approved_by }]),
    );
    const blocks = await Promise.all(
      pending.map(async (r) => {
        const posts =
          r.kind === 'standing'
            ? await heldSince(ctx, r)
            : await getAdminMessage(ctx.db, r.messageId ?? 0).then((m) => (m ? [m] : []));
        return requestBlock(r, groupOf(r.groupId, r.botProfileId), posts, csrf, standingOf.get(r.memberId) ?? null, terms);
      }),
    );

    const { rows: approved } = await ctx.db.query<{
      member_id: string;
      name: string | null;
      group_id: string | number | null;
      opted_in_at: string;
      approved_by: string | null;
    }>(
      `SELECT c.member_id, last.sender_display_name AS name, last.group_id, c.opted_in_at, c.approved_by
         FROM consent c
         LEFT JOIN LATERAL (
           SELECT sender_display_name, group_id FROM messages
            WHERE sender_member_id = c.member_id AND sender_display_name <> '' ORDER BY sent_at DESC LIMIT 1
         ) last ON TRUE
        WHERE c.revoked_at IS NULL AND c.approved_at IS NOT NULL
        ORDER BY name`,
    );
    const released = await listRequests(ctx.db, { state: 'approved', kind: 'single' });

    // The groups she is in first. A number she has left gets no request any more: it is shown apart,
    // with what was set for it, and there is nothing to switch (CCB-S6-042).
    const list = await groupsOf(ctx.db, null);
    const labels = new Map([...list.current, ...list.left].map((g) => [g.groupId, g.label]));
    const inNow = new Set(list.current.map((g) => g.groupId));
    const settings = await Promise.all(
      // A channel has no members who could ask, so it is not among them.
      [...new Set([...inNow, ...groups.ids])].filter((id) => !list.channels.has(id)).sort((a, b) => Number(inNow.has(b)) - Number(inNow.has(a))).map(async (id) => ({
        id,
        left: list.known && !inNow.has(id),
        name: labels.get(id) ?? groups.of(id),
        short: groups.nameOf(id) ?? `number ${String(id)}`,
        on: await needsApproval(ctx.db, id),
      })),
    );
    const target = (await getSetting(ctx.db, NOTIFY_SETTING)) as NotifyTarget | undefined;
    let candidates: NotifyTarget[] = [];
    let candidatesFailed = false;
    try {
      candidates = await listOperatorCandidates();
    } catch (err) {
      candidatesFailed = true;
      status.error(
        `The people she could tell about requests could not be listed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const key = (c: NotifyTarget): string => `${c.botProfileId}:${c.groupId}:${c.groupMemberId}`;
    const chosen = target ? key(target) : '';

    const flash = FLASH[req.query.flash ?? ''] && Object.hasOwn(FLASH, req.query.flash ?? '')
      ? FLASH[req.query.flash ?? '']
      : undefined;
    const said = req.query.error
      ? notice('warn', 'Not saved', req.query.error)
      : flash
        ? notice(flash[1] === 'ok' ? 'ok' : 'warn', flash[0])
        : '';

    const waiting = section({
      title: `Waiting for you (${String(pending.length)})`,
      id: 'waiting',
      purpose:
        'What members asked to publish. Each request shows who asked, in which group, when, what they agreed to and what would become public. You can only answer what a member asked for; nobody publishes for a member, not even you.',
      scope: 'all',
      body:
        blocks.length > 0
          ? html`${blocks}`
          : html`<div class="cb mut" data-none>Nobody is waiting.</div>`,
    });

    const members = section({
      title: 'Approved members',
      id: 'approved',
      purpose:
        'Members whose posts appear by themselves, from the day they asked. Taking an approval back hides their posts at once and destroys nothing; the member can ask again.',
      scope: 'all',
      body:
        approved.length > 0
          ? cards(table(
              ['Member', 'Group', 'Publishing since', 'Approved by', ''],
              approved.map(
                (a) => html`<tr>
                  <td class="pb-strong" data-l="Member">${a.name ?? truncate(a.member_id, 12)}</td>
                  <td data-l="Group">${a.group_id === null ? '' : groupOf(Number(a.group_id))}</td>
                  <td class="mut" data-l="Publishing since">${fmtDate(a.opted_in_at)}</td>
                  <td class="mut" data-l="Approved by">
                    ${a.approved_by === 'before-approval'
                      ? 'Nobody. They agreed before your approval was needed, and that was enough then.'
                      : a.approved_by === 'approval-off'
                        ? 'Nobody. Approval was switched off for their group when they agreed.'
                        : (a.approved_by ?? '')}
                  </td>
                  <td>
                    ${actionButton(
                      'Withdraw approval',
                      `/approvals/members/${encodeURIComponent(a.member_id)}/withdraw`,
                      csrf,
                      '',
                      'slate',
                      {
                        ask: `Take back the approval of ${a.name ?? 'this member'}? Their posts are hidden at once.`,
                        yes: 'Yes, take it back',
                        done: 'Taken back',
                        gone: 'tr',
                      },
                    )}
                  </td>
                </tr>`,
              ),
              680,
            ))
          : html`<div class="cb mut">No member is approved.</div>`,
    });

    const singles = section({
      title: 'Single posts you approved',
      id: 'single-posts',
      purpose:
        'One post a member asked to publish without agreeing to anything else. Taking it back hides that post at once.',
      scope: 'all',
      body:
        released.length > 0
          ? cards(table(
              ['Member', 'Group', 'Approved', '', ''],
              released.map(
                (r) => html`<tr>
                  <td class="pb-strong" data-l="Member">
                    ${r.withName ? r.displayName : `${r.displayName} (published without the name)`}
                  </td>
                  <td data-l="Group">${groupOf(r.groupId, r.botProfileId)}</td>
                  <td class="mut" data-l="Approved">${fmtDate(r.decidedAt)}</td>
                  <td>
                    ${r.messageId === null
                      ? ''
                      : textLink(`/publishing/archive?id=${String(r.messageId)}`, 'See the post')}
                  </td>
                  <td>
                    ${actionButton(
                      'Take back',
                      `/approvals/releases/${r.id}/withdraw`,
                      csrf,
                      '',
                      'slate',
                      {
                        ask: 'Take this post back? It is hidden at once.',
                        yes: 'Yes, take it back',
                        done: 'Taken back',
                        gone: 'tr',
                      },
                    )}
                  </td>
                </tr>`,
              ),
              640,
            ))
          : html`<div class="cb mut">None.</div>`,
    });

    const groupSwitches = section({
      title: 'Which groups need your approval',
      id: 'groups',
      purpose: html`One switch per group. It decides what happens to a request made from then on, and it is on
        unless you switch it off. On: a request waits at the top of this page until you decide. Off: a request
        counts as approved the moment the member confirms it, and she no longer tells them that you look first.
        Switching changes nothing that exists: a waiting request stays waiting, and everything you approved
        stays public. The number behind a name is the bot's own number for that group, and the switch
        belongs to the number: when a bot joins a group again the group gets a new number, which starts at
        Needed. That is why one group can stand here twice.`,
      scope: 'Each group',
      body:
        settings.length > 0
          ? html`${settings.map(
              (g) => g.left ? leftGroup(g) : html`<form method="post" action="/approvals/groups/${g.id}" data-save>
                <input type="hidden" name="_csrf" value="${csrf}" />
                <input type="hidden" name="needsApproval" value="off" />
                ${row({
                  label: `Approval in ${g.name}`,
                  id: `group-${String(g.id)}`,
                  hint: g.on
                    ? 'A request from this group waits for you.'
                    : 'A request from this group takes effect the moment the member confirms it, without you.',
                  control: field.toggle('needsApproval', g.on, {
                    value: 'on',
                    on: 'Needed',
                    off: 'Not needed',
                  }),
                })}
                <div class="sa sa-nojs">
                  <button type="submit" class="bt bt-s b1">Save for ${g.short}</button>
                </div>
              </form>`,
            )}`
          : html`<div class="cb mut">She is in no group yet, so there is nothing to switch.</div>`,
    });

    const unreachable = target !== undefined && !candidates.some((c) => key(c) === chosen);
    const told = section({
      title: 'How you are told',
      id: 'how-you-are-told',
      purpose:
        'A line at the top of every page of this panel shows waiting requests. She can also write to you in a direct chat: when somebody asks, and when her language model has not answered for ten minutes and when it is back.',
      scope: 'all',
      form: { action: '/approvals/notify', csrf },
      rows: [
        row({
          label: 'Write to',
          id: 'write-to',
          hint: 'Choose yourself among the owners and admins of her groups. The first time, you accept her invitation in SimpleX. The group has to allow direct messages.',
          control: field.select('target', chosen, [
            ['', 'Nobody'],
            ...candidates.map((c): [string, string] => [key(c), c.name]),
            ...(unreachable && target ? [[chosen, `${target.name} (not reachable right now)`] as [string, string]] : []),
          ]),
          ...(candidatesFailed
            ? { blocked: 'The owners and admins could not be listed just now, so only "Nobody" is offered. She has to be running.' }
            : candidates.length === 0
              ? {
                  blocked:
                    'No owner or admin was found in her groups, so there is nobody to choose yet. She has to be running and be a member of a group.',
                }
              : {}),
        }),
      ],
    });

    reply.type('text/html');
    return page({
      title: 'Approvals',
      active: 'publishing:approvals',
      csrfToken: csrf,
      body: html`${pageHead('publishing:approvals', {
        purpose: html`Nothing a member asks to publish is public until you approve it. You decide here, and
          nowhere else. <a href="/publishing">How publishing works</a>`,
      })}${said}${waiting}${members}${singles}${groupSwitches}${told}`,
    });
  });

  const back = (reply: FastifyReply, flash: string): FastifyReply =>
    reply.redirect(`/publishing/approvals?flash=${flash}`);
  const actor = (req: FastifyRequest): string => req.session?.username ?? 'unknown';
  const idOf = (raw: string): number | null => (/^\d{1,15}$/.test(raw) ? Number(raw) : null);

  async function answer(
    req: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
    approve: boolean,
  ): Promise<unknown> {
    const id = idOf(req.params.id);
    if (id === null) return reply.code(400).send({ error: 'bad id' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    const reason = typeof body['reason'] === 'string' ? body['reason'].trim().slice(0, 300) : '';
    const outcome = await decide(ctx.transaction, id, approve, actor(req), reason || null);
    if (outcome === 'approved' || outcome === 'refused') {
      const r = await getRequest(ctx.db, id);
      await writeAudit(ctx.db, actor(req), `publication.${outcome}`, `request:${id}`, {
        kind: r?.kind,
        memberId: r?.memberId,
        messageId: r?.messageId,
      });
      return back(reply, outcome);
    }
    return back(reply, outcome === 'post-gone' ? 'postgone' : outcome === 'old-terms' ? 'oldterms' : 'gone');
  }

  app.post<{ Params: { id: string } }>('/approvals/:id/approve', (req, reply) =>
    answer(req, reply, true),
  );
  app.post<{ Params: { id: string } }>('/approvals/:id/refuse', (req, reply) =>
    answer(req, reply, false),
  );

  app.post<{ Params: { memberId: string } }>(
    '/approvals/members/:memberId/withdraw',
    async (req, reply) => {
      if (!(await withdrawApproval(ctx.db, req.params.memberId))) return back(reply, 'gone');
      await writeAudit(ctx.db, actor(req), 'publication.approval-withdrawn', req.params.memberId);
      return back(reply, 'withdrawn');
    },
  );

  app.post<{ Params: { id: string } }>('/approvals/releases/:id/withdraw', async (req, reply) => {
    const id = idOf(req.params.id);
    if (id === null || !(await withdrawReleaseById(ctx.db, id))) return back(reply, 'gone');
    await writeAudit(ctx.db, actor(req), 'publication.release-withdrawn', `request:${id}`);
    return back(reply, 'withdrawn');
  });

  app.post<{ Params: { id: string } }>('/approvals/groups/:id', async (req, reply) => {
    const id = idOf(req.params.id);
    // One value, as the button of before sent it; or the switch's two, a hidden "off" and,
    // when it is on, the checkbox's "on" after it. The last one is what the operator set.
    const sent = (req.body as Record<string, unknown> | undefined)?.['needsApproval'];
    const value: unknown = Array.isArray(sent) ? sent[sent.length - 1] : sent;
    if (id === null || (value !== 'on' && value !== 'off')) {
      return reply.code(400).send({ error: 'bad request' });
    }
    await setNeedsApproval(ctx.db, id, value === 'on');
    await writeAudit(ctx.db, actor(req), 'publication.group-setting', `group:${id}`, {
      needsApproval: value === 'on',
    });
    return back(reply, 'group');
  });

  app.post('/approvals/notify', async (req, reply) => {
    const value = (req.body as Record<string, unknown> | undefined)?.['target'];
    if (value === '' || value === undefined) {
      await setSetting(ctx.db, NOTIFY_SETTING, null);
      await writeAudit(ctx.db, actor(req), 'publication.notify', null);
      return back(reply, 'nonotify');
    }
    const found = (await listOperatorCandidates()).find(
      (c) => `${c.botProfileId}:${c.groupId}:${c.groupMemberId}` === value,
    );
    if (!found) {
      // Said as an error in the address, so that the save bar reports it as not saved.
      return reply.redirect(
        `/publishing/approvals?error=${encodeURIComponent('That person is no longer available. Nothing changed.')}#how-you-are-told`,
      );
    }
    await setSetting(ctx.db, NOTIFY_SETTING, found);
    await writeAudit(ctx.db, actor(req), 'publication.notify', found.name);
    return back(reply, 'notify');
  });
}
