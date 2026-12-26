/**
 * Approvals (CCB-S6-023, D-284): what members asked to publish, waiting for the operator.
 *
 * THE OPERATOR CAN APPROVE, REFUSE AND TAKE AN APPROVAL BACK. There is no route here that
 * creates a request: nobody publishes for a member, not even he.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { badge, fmtDate, pageHeader, truncate } from './ui.js';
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
import { decide } from '../../consent/approval.js';
import { NOTIFY_SETTING, type NotifyTarget } from '../../consent/approval-notices.js';
import { listOperatorCandidates } from '../../bot/runtime/admin-actions.js';
import { status } from '../status.js';

const HELD_SHOWN = 30;

const FLASH: Record<string, [string, 'ok' | 'warn']> = {
  approved: ['Approved. She tells the member.', 'ok'],
  refused: ['Refused. Nothing of it is public, and she tells the member.', 'ok'],
  gone: ['That request is no longer waiting: the member may have taken it back.', 'warn'],
  postgone: ['That post is no longer held, so there is nothing to approve. Refuse it instead.', 'warn'],
  withdrawn: ['Approval taken back. The posts are hidden.', 'ok'],
  group: ['Saved.', 'ok'],
  notify: ['Saved. She will write to you when somebody asks.', 'ok'],
  nonotify: ['Saved. Nobody is written to; only the bar in the console shows new requests.', 'warn'],
  badtarget: ['That person is no longer available. Nothing changed.', 'warn'],
};

async function groupNames(ctx: ViewContext): Promise<Map<number, string>> {
  const { rows } = await ctx.db.query<{ id: string | number; name: string | null }>(
    `SELECT g.id, (SELECT group_name FROM cinderella_bot_group_memberships x
                    WHERE x.group_id = g.id ORDER BY x.at DESC LIMIT 1) AS name
       FROM (SELECT DISTINCT group_id AS id FROM messages
             UNION SELECT group_id FROM cinderella_bot_group_memberships) g
      ORDER BY g.id`,
  );
  return new Map(rows.map((r) => [Number(r.id), r.name ?? `group ${String(r.id)}`]));
}

/** What a standing request would release: the member's posts since they asked. */
async function heldSince(ctx: ViewContext, r: PublicationRequest): Promise<AdminMessage[]> {
  const { rows } = await ctx.db.query<{ id: string | number }>(
    `SELECT id FROM messages
      WHERE sender_member_id = $1 AND sent_at >= $2 AND NOT is_bot AND NOT deleted
        AND NOT group_deleted AND content_swept_at IS NULL
        AND coalesce(member_category, '') NOT IN ('consent','confirmation','pending')
      ORDER BY sent_at DESC LIMIT ${HELD_SHOWN}`,
    [r.memberId, r.requestedAt],
  );
  const found = await Promise.all(rows.map((row) => getAdminMessage(ctx.db, Number(row.id))));
  return found.filter((m): m is AdminMessage => m !== null);
}

function post(m: AdminMessage): SafeHtml {
  return html`<li class="flex gap-3 border-t border-slate-100 py-2">
    ${m.type === 'text' || m.type === 'link' ? null : mediaCell(m)}
    <div class="min-w-0">
      <div class="flex flex-wrap items-baseline gap-2">
        <span class="text-xs text-slate-400">${fmtDate(m.sentAt)}</span>
        ${badge(m.type)}
      </div>
      ${m.textBody
        ? html`<p class="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700">
            ${truncate(m.textBody, 600)}
          </p>`
        : null}
    </div>
  </li>`;
}

function requestCard(
  r: PublicationRequest,
  group: string,
  posts: AdminMessage[],
  csrf: string,
): SafeHtml {
  const agreed =
    r.kind === 'standing'
      ? ['words and media', 'name', ...(r.withPicture ? ['profile picture'] : []), ...(r.withReactions ? ['reactions'] : [])]
      : ['this one post and its media', ...(r.withName ? ['name'] : ['no name']), ...(r.withName && r.withPicture ? ['profile picture'] : [])];
  return html`<section class="admin-card" data-request="${r.id}">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="text-base font-semibold text-slate-900">${r.displayName}</h2>
      ${badge(r.kind === 'standing' ? 'from now on' : 'one post', r.kind === 'standing' ? 'blue' : 'slate')}
      <span class="text-sm text-slate-500">${group}, asked ${fmtDate(r.requestedAt)}</span>
    </div>
    <p class="mt-1 text-sm text-slate-600">Agreed to: ${agreed.join(', ')}.</p>
    <h3 class="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
      ${r.kind === 'standing' ? 'Held since the request, released if you approve' : 'The post'}
    </h3>
    ${posts.length > 0
      ? html`<ul class="mt-1">${posts.map(post)}</ul>`
      : html`<p class="mt-1 text-sm text-slate-500">
          ${r.kind === 'standing' ? 'Nothing written since the request yet.' : 'This post is no longer held.'}
        </p>`}
    <div class="mt-3 flex flex-wrap items-end gap-3">
      <form method="post" action="/approvals/${r.id}/approve">
        <input type="hidden" name="_csrf" value="${csrf}" />
        <button type="submit" class="rounded-lg border border-emerald-200 px-4 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50">
          Approve
        </button>
      </form>
      <form method="post" action="/approvals/${r.id}/refuse" class="flex flex-1 flex-wrap items-end gap-2">
        <input type="hidden" name="_csrf" value="${csrf}" />
        <label class="min-w-[14rem] flex-1 text-xs text-slate-500">
          Reason she passes on (optional)
          <input type="text" name="reason" maxlength="300" class="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm text-slate-800" />
        </label>
        <button type="submit" class="rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50">
          Refuse
        </button>
      </form>
    </div>
  </section>`;
}

export function registerApprovals(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { flash?: string } }>('/approvals', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const groups = await groupNames(ctx);
    const groupOf = (id: number): string => groups.get(id) ?? `group ${String(id)}`;

    const pending = await listRequests(ctx.db, { state: 'pending' });
    const cards = await Promise.all(
      pending.map(async (r) => {
        const posts =
          r.kind === 'standing'
            ? await heldSince(ctx, r)
            : await getAdminMessage(ctx.db, r.messageId ?? 0).then((m) => (m ? [m] : []));
        return requestCard(r, groupOf(r.groupId), posts, csrf);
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
            WHERE sender_member_id = c.member_id ORDER BY sent_at DESC LIMIT 1
         ) last ON TRUE
        WHERE c.revoked_at IS NULL AND c.approved_at IS NOT NULL
        ORDER BY name`,
    );
    const released = await listRequests(ctx.db, { state: 'approved', kind: 'single' });

    const settings = await Promise.all(
      [...groups].map(async ([id, name]) => ({ id, name, on: await needsApproval(ctx.db, id) })),
    );
    const target = (await getSetting(ctx.db, NOTIFY_SETTING)) as NotifyTarget | undefined;
    let candidates: NotifyTarget[] = [];
    try {
      candidates = await listOperatorCandidates();
    } catch (err) {
      status.error(
        `The people she could tell about requests could not be listed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const chosen = target ? `${target.botProfileId}:${target.groupId}:${target.groupMemberId}` : '';

    const flash = FLASH[req.query.flash ?? ''] && Object.hasOwn(FLASH, req.query.flash ?? '')
      ? FLASH[req.query.flash ?? '']
      : undefined;

    const body = html`
      ${pageHeader(
        'Approvals',
        'Nothing a member asks to publish is public until you approve it. You can only answer what a member asked for.',
      )}
      ${flash
        ? html`<p class="mb-4 rounded-lg border px-3 py-2 text-sm ${flash[1] === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}">${flash[0]}</p>`
        : null}

      <h2 class="mb-2 text-sm font-semibold text-slate-700">Waiting for you (${pending.length})</h2>
      ${cards.length > 0
        ? html`<div class="flex flex-col gap-4">${cards}</div>`
        : html`<p class="text-sm text-slate-500">Nobody is waiting.</p>`}

      <h2 class="mb-2 mt-8 text-sm font-semibold text-slate-700">Approved members</h2>
      <div class="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table class="w-full text-left text-sm">
          <thead>
            <tr class="text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th class="px-3 py-2">Member</th><th class="px-3 py-2">Group</th>
              <th class="px-3 py-2">Publishing since</th><th class="px-3 py-2">Approved by</th><th class="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            ${approved.length > 0
              ? approved.map(
                  (a) => html`<tr class="border-t border-slate-100">
                    <td class="px-3 py-2">${a.name ?? truncate(a.member_id, 12)}</td>
                    <td class="px-3 py-2">${a.group_id === null ? '' : groupOf(Number(a.group_id))}</td>
                    <td class="px-3 py-2 text-slate-500">${fmtDate(a.opted_in_at)}</td>
                    <td class="px-3 py-2 text-slate-500">${a.approved_by === 'before-approval' ? 'before approval existed' : a.approved_by === 'approval-off' ? 'approval switched off' : (a.approved_by ?? '')}</td>
                    <td class="px-3 py-2">${actionButton('Withdraw approval', `/approvals/members/${encodeURIComponent(a.member_id)}/withdraw`, csrf, '', 'red')}</td>
                  </tr>`,
                )
              : html`<tr><td colspan="5" class="px-3 py-6 text-center text-slate-400">No member is approved.</td></tr>`}
          </tbody>
        </table>
      </div>

      <h2 class="mb-2 mt-8 text-sm font-semibold text-slate-700">Single posts you approved</h2>
      ${released.length > 0
        ? html`<ul class="rounded-xl border border-slate-200 bg-white px-3 shadow-sm">
            ${released.map(
              (r) => html`<li class="flex flex-wrap items-center gap-3 border-t border-slate-100 py-2 text-sm first:border-t-0">
                <span class="font-medium">${r.withName ? r.displayName : `${r.displayName} (published without the name)`}</span>
                <span class="text-slate-500">${groupOf(r.groupId)}, approved ${fmtDate(r.decidedAt)}</span>
                <a class="text-sky-700 underline" href="/messages">Messages</a>
                ${actionButton('Take back', `/approvals/releases/${r.id}/withdraw`, csrf, '', 'red')}
              </li>`,
            )}
          </ul>`
        : html`<p class="text-sm text-slate-500">None.</p>`}

      <h2 class="mb-2 mt-8 text-sm font-semibold text-slate-700">Which groups need approval</h2>
      <p class="mb-2 text-sm text-slate-600">
        One switch per group, and it decides what happens to a request made <strong>from then on</strong>.
        With approval on, a member's request waits in the list at the top of this page until you decide.
        With approval off, a request takes effect the moment the member confirms it, and she no longer
        tells them that you approve first.
      </p>
      <p class="mb-2 text-xs text-slate-500">
        Switching changes nothing that already exists. Requests that are waiting stay waiting: switching
        approval off does not approve them, so approve or refuse each one above. Everything you already
        approved stays public, and switching approval back on does not take any of it back.
      </p>
      <ul class="rounded-xl border border-slate-200 bg-white px-3 shadow-sm">
        ${settings.map(
          (g) => html`<li class="flex flex-wrap items-center gap-3 border-t border-slate-100 py-2 text-sm first:border-t-0">
            <span class="min-w-[10rem] font-medium">${g.name}</span>
            ${g.on ? badge('publication needs approval', 'green') : badge('no approval needed', 'amber')}
            <form method="post" action="/approvals/groups/${g.id}" class="inline">
              <input type="hidden" name="_csrf" value="${csrf}" />
              <input type="hidden" name="needsApproval" value="${g.on ? 'off' : 'on'}" />
              <button type="submit" class="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100">
                ${g.on ? 'Switch approval off' : 'Require approval'}
              </button>
            </form>
          </li>`,
        )}
      </ul>

      <h2 class="mb-2 mt-8 text-sm font-semibold text-slate-700">How you are told</h2>
      <div class="admin-card">
        <p class="mb-2 text-sm text-slate-600">
          A bar in this console shows waiting requests. She can also write to you in a direct chat when somebody asks.
          Choose yourself among the owners and admins of her groups; the first time you accept her invitation in SimpleX.
          The group has to allow direct messages.
        </p>
        <form method="post" action="/approvals/notify" class="flex flex-wrap items-end gap-2">
          <input type="hidden" name="_csrf" value="${csrf}" />
          <label class="text-xs text-slate-500">
            Write to
            <select name="target" class="mt-1 block rounded-lg border border-slate-300 px-2 py-2 text-sm text-slate-800">
              <option value="">Nobody</option>
              ${candidates.map((c) => {
                const value = `${c.botProfileId}:${c.groupId}:${c.groupMemberId}`;
                return value === chosen
                  ? html`<option value="${value}" selected>${c.name}</option>`
                  : html`<option value="${value}">${c.name}</option>`;
              })}
              ${target && !candidates.some((c) => `${c.botProfileId}:${c.groupId}:${c.groupMemberId}` === chosen)
                ? html`<option value="${chosen}" selected>${target.name} (not reachable right now)</option>`
                : null}
            </select>
          </label>
          <button type="submit" class="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">Save</button>
        </form>
      </div>
    `;
    reply.type('text/html');
    return page({ title: 'Approvals', active: 'approvals', csrfToken: csrf, body });
  });

  const back = (reply: FastifyReply, flash: string): FastifyReply =>
    reply.redirect(`/approvals?flash=${flash}`);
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
    return back(reply, outcome === 'post-gone' ? 'postgone' : 'gone');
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
    const value = (req.body as Record<string, unknown> | undefined)?.['needsApproval'];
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
    if (!found) return back(reply, 'badtarget');
    await setSetting(ctx.db, NOTIFY_SETTING, found);
    await writeAudit(ctx.db, actor(req), 'publication.notify', found.name);
    return back(reply, 'notify');
  });
}
