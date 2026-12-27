/**
 * Publishing, Reports and holds, Reports (CCB-S2-009; its place and look CCB-S6-035). Operator-only (behind the existing auth
 * guard). One row per reported message, grouped, with the consent/auth-gated preview
 * (the same getAdminMessage the Messages browser uses). Actions — take down, resolve,
 * dismiss — each write an audit entry; delete/edit are deferred to the Messages
 * browser via a deep link. Reporting never hides content; only the operator's takedown
 * removes it (visible-until-review).
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { html, page, raw, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { fmtDate, notice, pageHead, section, tag, textLink, truncate } from './ui.js';
import { actionButton, mediaCell } from './messages.js';
import { getAdminMessage, type AdminMessage } from '../../db/admin-queries.js';
import { setModerationState } from '../../db/messages.js';
import { writeAudit } from '../../db/audit.js';
import {
  listReportGroups,
  setReportsStatusForMessage,
  type ReportGroup,
  type ReportStatusFilter,
} from '../../db/reports.js';

const STATUS_FILTERS: ReportStatusFilter[] = ['open', 'resolved', 'dismissed', 'all'];
const BACK_RE = /^\?status=(open|resolved|dismissed|all)$/;
const REPORT_FLASH: Record<string, string> = {
  takedown: 'Taken off the website, and its open reports are resolved.',
  resolve: 'Marked as resolved.',
  dismiss: 'Dismissed.',
  gone: 'That message no longer exists.',
};
const STATUS_WORDS: Record<ReportStatusFilter, string> = {
  open: 'Open',
  resolved: 'Resolved',
  dismissed: 'Dismissed',
  all: 'All',
};
/** Where this page is read. Its forms still post to `/reports/...`. */
const REPORTS = '/publishing/reports';
const REASON_LABELS: Record<string, string> = {
  illegal: 'Illegal',
  spam: 'Spam',
  copyright: 'Copyright',
  other: 'Other',
};

export function registerReports(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { status?: string; flash?: string } }>(REPORTS, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const status: ReportStatusFilter = STATUS_FILTERS.includes(
      req.query.status as ReportStatusFilter,
    )
      ? (req.query.status as ReportStatusFilter)
      : 'open';
    const back = `?status=${status}`;
    const flashKey = req.query.flash ?? '';
    // Own-key guard: a crafted ?flash=constructor would otherwise resolve an
    // inherited Object.prototype member (a function) and 500 the render.
    const flash = Object.hasOwn(REPORT_FLASH, flashKey) ? REPORT_FLASH[flashKey] : '';

    const groups = await listReportGroups(ctx.db, status);
    const rows = await Promise.all(
      groups.map(async (g) => ({ g, m: await getAdminMessage(ctx.db, g.messageId) })),
    );
    const live = ctx.settings.get();

    const queue = section({
      title: 'Reports',
      id: 'reports',
      purpose: html`What a visitor of the public stream flagged, one entry per message. A report never hides
        anything: the item stays public until you take it off the website. "Resolve" means you looked and
        dealt with it; "Dismiss" means the report was unfounded. A report of illegal content also keeps the
        item from being deleted while you look, for ${String(live.holdDays)} days; those items are under
        <a href="/publishing/reports/holds">Evidence holds</a>. How long that is, and after how many
        dismissed reports a source is no longer believed
        (now ${live.holdAbuseThreshold === 0 ? 'never' : `after ${String(live.holdAbuseThreshold)}`}), is set under
        <a href="/system/settings#reports-of-illegal-content">System, Settings</a>.`,
      scope: 'all',
      body: html`<nav class="pb-pick" aria-label="Which reports">
          <span class="mut">Show</span>
          ${STATUS_FILTERS.map(
            (s) =>
              html`<a href="${REPORTS}?status=${s}" ${s === status ? raw('aria-current="true"') : ''}
                >${STATUS_WORDS[s]}</a
              >`,
          )}
        </nav>
        ${rows.length === 0
          ? html`<div class="cb mut" data-none>
              ${status === 'open' ? 'No open report. Nothing to review.' : 'No report of this kind.'}
            </div>`
          : rows.map(({ g, m }) => reportRow(g, m, csrf, back))}`,
    });

    reply.type('text/html');
    return page({
      title: 'Reports',
      active: 'publishing:reports',
      csrfToken: csrf,
      body: html`${pageHead('publishing:reports', { tab: 'reports' })}${flash ? notice('ok', flash) : ''}${queue}`,
    });
  });

  async function transition(
    req: FastifyRequest<{ Params: { messageId: string } }>,
    reply: FastifyReply,
    action: 'takedown' | 'resolve' | 'dismiss',
  ): Promise<unknown> {
    const id = Number.parseInt(req.params.messageId, 10);
    if (!Number.isInteger(id) || id < 1) return reply.code(400).send({ error: 'bad id' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    const back =
      typeof body['back'] === 'string' && BACK_RE.test(body['back'])
        ? body['back']
        : '?status=open';
    const user = req.session?.username ?? 'unknown';

    const m = await getAdminMessage(ctx.db, id);
    if (!m) return reply.redirect(`${REPORTS}${back}&flash=gone`);

    if (action === 'takedown') {
      // Reuse the Messages takedown primitive — the item leaves published_messages, so
      // the public front + live-update drop it — then auto-resolve its open reports.
      await setModerationState(ctx.db, id, 'rejected');
      await setReportsStatusForMessage(ctx.db, id, 'resolved', user);
      await writeAudit(ctx.db, user, 'report.takedown', `message:${id}`, {
        type: m.type,
        senderMemberId: m.senderMemberId,
        wasPublished: m.published,
      });
    } else if (action === 'resolve') {
      await setReportsStatusForMessage(ctx.db, id, 'resolved', user);
      await writeAudit(ctx.db, user, 'report.resolve', `message:${id}`, { type: m.type });
    } else {
      await setReportsStatusForMessage(ctx.db, id, 'dismissed', user);
      await writeAudit(ctx.db, user, 'report.dismiss', `message:${id}`, { type: m.type });
    }
    return reply.redirect(`${REPORTS}${back}&flash=${action}`);
  }

  app.post<{ Params: { messageId: string } }>('/reports/:messageId/takedown', (req, reply) =>
    transition(req, reply, 'takedown'),
  );
  app.post<{ Params: { messageId: string } }>('/reports/:messageId/resolve', (req, reply) =>
    transition(req, reply, 'resolve'),
  );
  app.post<{ Params: { messageId: string } }>('/reports/:messageId/dismiss', (req, reply) =>
    transition(req, reply, 'dismiss'),
  );
}

/** One entry of the queue: the message as the operator may see it, what was reported, and what he can do. */
function reportRow(g: ReportGroup, m: AdminMessage | null, csrf: string, back: string): SafeHtml {
  const preview = m
    ? html`<div class="pb-preview">
        ${mediaCell(m)}
        <div class="pb-grow">
          <div class="pb-head">
            <span class="pb-name">${m.senderDisplayName}</span>
            <span class="mut sm">${fmtDate(m.sentAt)}</span>
            ${tag(m.type)} ${m.published ? tag('public', 'on') : tag('not public', 'off')}
            ${m.deleted || m.groupDeleted ? tag('deleted', 'off') : null}
          </div>
          ${m.textBody ? html`<p class="pb-text">${truncate(m.textBody, 160)}</p>` : null}
        </div>
      </div>`
    : html`<span class="mut">Message ${g.messageId} no longer exists.</span>`;

  return html`<div class="pb-item pb-cols" data-report="${g.messageId}">
    <div class="pb-grow">${preview}</div>
    <div class="pb-side">
      <div class="pb-head">${g.reasons.map((r) => tag(REASON_LABELS[r] ?? r, 'warn'))}</div>
      <div class="mut sm">
        ${g.reportCount} report${g.reportCount === 1 ? '' : 's'}, first ${fmtDate(g.firstAt)}, last
        ${fmtDate(g.lastAt)}
      </div>
      ${g.latestNote ? html`<p class="pb-quote">"${truncate(g.latestNote, 220)}"</p>` : null}
      <div class="pb-acts">
        ${m && m.published
          ? actionButton('Take off the website', `/reports/${g.messageId}/takedown`, csrf, back, 'slate')
          : null}
        ${actionButton('Resolve', `/reports/${g.messageId}/resolve`, csrf, back, 'green')}
        ${actionButton('Dismiss', `/reports/${g.messageId}/dismiss`, csrf, back, 'slate')}
        ${textLink(`/publishing/archive?id=${String(g.messageId)}`, 'Open in Messages')}
      </div>
    </div>
  </div>`;
}
