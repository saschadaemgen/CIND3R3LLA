/**
 * Publishing, Consent (A3; the page of the new structure, CCB-S6-035).
 *
 * Two things that belong together and used to stand on two pages: who agreed to be published,
 * and the words that count as a yes and a no when she asks.
 *
 * The list is read-only on purpose. Consent is only ever given and taken back by the members
 * themselves; there is deliberately NO control here that changes anybody's consent.
 *
 * The words are part of the conversation settings and are saved by their handler
 * (`POST /interaction`, `section=consent`), which interaction.ts owns; this page shows the form.
 */

import type { FastifyInstance } from 'fastify';
import { consentOverview } from '../../db/admin-queries.js';
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { flash, fmtDate, pageHead, section, table, tag, truncate } from './ui.js';
import { consentWordsForm, consentWordsRows } from './interaction.js';

export function registerConsent(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { saved?: string; error?: string; ok?: string } }>('/publishing/consent', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const rows = await consentOverview(ctx.db);
    const named = await ctx.db.query<{ id: string | number; name: string }>(
      'SELECT group_id AS id, group_name AS name FROM cinderella_bot_group_memberships ORDER BY at',
    );
    const names = new Map(named.rows.map((r) => [Number(r.id), r.name]));
    const groupsOf = (ids: number[]): string =>
      [...new Set(ids.map((id) => names.get(id) ?? `group ${id}`))].sort().join(', ');
    const byGroup = [...rows].sort((x, y) => groupsOf(x.groupIds).localeCompare(groupsOf(y.groupIds)));
    const extra = (active: boolean, at: string | null): SafeHtml =>
      active && at !== null ? tag('Yes', 'on') : tag('No', 'off');

    const who = section({
      title: 'Who agreed',
      id: 'who-agreed',
      scope: 'all',
      purpose: html`Only members give consent and take it back, so nothing here can be changed. Their
        words: with /publish, or by asking her and saying yes. Their picture and their reactions: only
        by saying yes when she asks about them. A member who agreed and is not approved yet waits under
        <a href="/publishing/approvals">Approvals</a>.`,
      body: html`${byGroup.length > 0
          ? table(
              ['Member', 'Group', 'Words', 'Picture', 'Reactions', 'Agreed', 'Taken back', 'Messages', 'Public'],
              byGroup.map(
                (c) =>
                  html`<tr>
                    <td title="${c.memberId}">
                      ${c.displayName ?? 'No message yet'}
                      <span class="font-mono sm mut" style="display:block">${truncate(c.memberId, 12)}</span>
                      ${c.declared ? html`<span class="sm" style="display:block;max-width:20rem">${c.declared}</span>` : ''}
                    </td>
                    <td>${groupsOf(c.groupIds)}</td>
                    <td>
                      ${c.revokedAt
                        ? tag('Taken back', 'off')
                        : c.approvedAt
                          ? tag('Yes', 'on')
                          : tag('Not approved', 'warn')}
                    </td>
                    <td>${extra(!c.revokedAt, c.pictureAt)}</td>
                    <td>${extra(!c.revokedAt, c.reactionsAt)}</td>
                    <td style="white-space:nowrap">${fmtDate(c.optedInAt)}</td>
                    <td style="white-space:nowrap">${c.revokedAt ? fmtDate(c.revokedAt) : 'No'}</td>
                    <td>${c.messageCount}</td>
                    <td>${c.publishedCount}</td>
                  </tr>`,
              ),
              900,
            )
          : html`<div class="cb mut">No member has agreed yet.</div>`}
        <div class="cb mut sm">
          A member who never agreed is not listed: nothing about their consent is stored.
        </div>`,
    });

    const s = ctx.interaction.get();
    const wordRows = consentWordsRows(s);
    const words = section({
      title: 'The words that count as yes and no',
      id: 'words',
      scope: 'all',
      purpose:
        'Before she publishes a member or takes them off the public archive, she asks and waits for an answer. These are the answers she accepts. /publish and /unpublish need no answer and always work.',
      form: consentWordsForm(csrf),
      rows: wordRows.rows,
      advanced: wordRows.advanced,
    });

    reply.type('text/html');
    return page({
      title: 'Consent',
      active: 'publishing:consent',
      csrfToken: csrf,
      body: html`${pageHead('publishing:consent')}${flash(req.query)}${who}${words}`,
    });
  });
}
