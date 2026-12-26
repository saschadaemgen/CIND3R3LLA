/**
 * Consent viewer (A3): read-only list of members' consent state. Consent is
 * only ever changed by the members themselves via /publish and /unpublish —
 * there are deliberately NO admin controls here.
 */

import type { FastifyInstance } from 'fastify';
import { consentOverview } from '../../db/admin-queries.js';
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { badge, fmtDate, pageHeader, truncate } from './ui.js';

export function registerConsent(app: FastifyInstance, ctx: ViewContext): void {
  app.get('/consent', async (req, reply) => {
    const rows = await consentOverview(ctx.db);
    const named = await ctx.db.query<{ id: string | number; name: string }>(
      'SELECT group_id AS id, group_name AS name FROM cinderella_bot_group_memberships ORDER BY at',
    );
    const names = new Map(named.rows.map((r) => [Number(r.id), r.name]));
    const groupsOf = (ids: number[]): string =>
      [...new Set(ids.map((id) => names.get(id) ?? `group ${id}`))].sort().join(', ');
    const byGroup = [...rows].sort((x, y) =>
      groupsOf(x.groupIds).localeCompare(groupsOf(y.groupIds)),
    );
    const state = (active: boolean, at: string | null): SafeHtml =>
      active && at !== null ? badge('confirmed', 'green') : badge('no', 'slate');

    const body = html`
      ${pageHeader(
        'Consent',
        'Read-only. Members alone grant and withdraw consent. Words: /publish or "publish me". Picture and reactions: only by saying yes to "publish me".',
      )}
      <div class="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table class="w-full min-w-[56rem] text-left">
          <thead>
            <tr class="text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th class="px-3 py-2">Member</th>
              <th class="px-3 py-2">Group</th>
              <th class="px-3 py-2">Words</th>
              <th class="px-3 py-2">Picture</th>
              <th class="px-3 py-2">Reactions</th>
              <th class="px-3 py-2">Opted in</th>
              <th class="px-3 py-2">Revoked</th>
              <th class="px-3 py-2">Messages</th>
              <th class="px-3 py-2">Published</th>
            </tr>
          </thead>
          <tbody>
            ${
              byGroup.length > 0
                ? byGroup.map(
                    (c) =>
                      html`<tr class="border-t border-slate-100">
                        <td class="px-3 py-2" title="${c.memberId}">
                          <span class="text-sm">${c.displayName ?? 'no message yet'}</span>
                          <span class="block font-mono text-xs text-slate-400">${truncate(c.memberId, 12)}</span>
                          ${c.declared
                            ? html`<span class="block max-w-xs text-xs text-amber-600">${c.declared}</span>`
                            : ''}
                        </td>
                        <td class="px-3 py-2 text-sm">${groupsOf(c.groupIds)}</td>
                        <td class="px-3 py-2">
                          ${c.revokedAt
                            ? badge('revoked', 'red')
                            : c.approvedAt
                              ? badge('confirmed', 'green')
                              : badge('not approved', 'amber')}
                        </td>
                        <td class="px-3 py-2">${state(!c.revokedAt, c.pictureAt)}</td>
                        <td class="px-3 py-2">${state(!c.revokedAt, c.reactionsAt)}</td>
                        <td class="px-3 py-2 text-sm text-slate-500">${fmtDate(c.optedInAt)}</td>
                        <td class="px-3 py-2 text-sm text-slate-500">${fmtDate(c.revokedAt)}</td>
                        <td class="px-3 py-2 text-sm">${c.messageCount}</td>
                        <td class="px-3 py-2 text-sm">${c.publishedCount}</td>
                      </tr>`,
                  )
                : html`<tr>
                    <td colspan="9" class="px-3 py-8 text-center text-sm text-slate-400">
                      No member has opted in yet.
                    </td>
                  </tr>`
            }
          </tbody>
        </table>
      </div>
      <p class="mt-3 text-sm text-slate-500">Members who never opted in are not listed: nothing about their consent is stored.</p>
    `;

    reply.type('text/html');
    return page({
      title: 'Consent',
      active: 'consent',
      csrfToken: req.session?.csrfToken ?? '',
      body,
    });
  });
}
