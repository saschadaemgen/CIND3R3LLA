/**
 * Publishing, Consent (A3; the page of the new structure, CCB-S6-035).
 *
 * What belongs together around a member's yes: who agreed to be published, the pages where the
 * rules can be read, and the words that count as a yes and a no when she asks.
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
import { groupsOf } from '../panel/groups.js';
import { consentWordsForm, consentWordsRows, legalPagesSection } from './interaction.js';

export function registerConsent(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { saved?: string; error?: string; ok?: string } }>('/publishing/consent', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const rows = await consentOverview(ctx.db);
    const list = await groupsOf(ctx.db, null);
    const names = new Map([...list.left, ...list.current].map((g) => [g.groupId, g.name]));
    const inWords = (ids: number[]): string =>
      [...new Set(ids.map((id) => names.get(id) ?? `a group whose name was not kept (group ${id})`))].sort().join(', ');
    const byGroup = [...rows].sort((x, y) => inWords(x.groupIds).localeCompare(inWords(y.groupIds)));
    const extra = (active: boolean, at: string | null): SafeHtml =>
      active && at !== null ? tag('Yes', 'on') : tag('No', 'off');

    const who = section({
      title: 'Who agreed',
      id: 'who-agreed',
      scope: 'all',
      purpose: html`Only members give consent and take it back, so nothing here can be changed. They
        ask in their own words or with /publish, she asks back once, and one yes covers their words, their name,
        their picture and their reactions. "No" beside a picture means that they said no to it, or agreed before all of that was one
        question. A member who agreed and is not approved yet waits under
        <a href="/publishing/approvals">Approvals</a>. "Paused" means that the terms have changed since they agreed: what is public
        stays, and nothing new goes public until they agree to the new ones. <a href="/publishing/terms">New terms</a>.`,
      body: html`${byGroup.length > 0
          ? table(
              ['Member', 'Group', 'Words', 'Terms', 'Picture', 'Reactions', 'Agreed', 'Taken back', 'Messages', 'Public'],
              byGroup.map(
                (c) =>
                  html`<tr>
                    <td title="${c.memberId}">
                      ${c.displayName ?? 'No message yet'}
                      <span class="font-mono sm mut" style="display:block">${truncate(c.memberId, 12)}</span>
                      ${c.declared ? html`<span class="sm" style="display:block;max-width:20rem">${c.declared}</span>` : ''}
                    </td>
                    <td>${inWords(c.groupIds)}</td>
                    <td>
                      ${c.revokedAt
                        ? tag('Taken back', 'off')
                        : c.approvedAt
                          ? tag('Yes', 'on')
                          : tag('Not approved', 'warn')}
                    </td>
                    <td style="white-space:nowrap" data-terms="${String(c.termsVersion)}">
                      Version ${String(c.termsVersion)}
                      ${!c.revokedAt && c.approvedAt && c.pausedFrom ? tag('Paused', 'warn') : ''}
                    </td>
                    <td>${extra(!c.revokedAt, c.pictureAt)}</td>
                    <td>${extra(!c.revokedAt, c.reactionsAt)}</td>
                    <td style="white-space:nowrap">${fmtDate(c.optedInAt)}</td>
                    <td style="white-space:nowrap">${c.revokedAt ? fmtDate(c.revokedAt) : 'No'}</td>
                    <td>${c.messageCount}</td>
                    <td>${c.publishedCount}</td>
                  </tr>`,
              ),
              980,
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
        'Before she publishes a member or takes them off the public archive, she asks and waits for an answer. These are the answers she accepts. Where somebody plainly wants to be taken off, in words or with /unpublish, she does it at once and asks nothing.',
      form: consentWordsForm(csrf),
      rows: wordRows.rows,
      advanced: wordRows.advanced,
    });

    reply.type('text/html');
    return page({
      title: 'Consent',
      active: 'publishing:consent',
      csrfToken: csrf,
      body: html`${pageHead('publishing:consent')}${flash(req.query)}${who}${legalPagesSection(s, csrf)}${words}`,
    });
  });
}
