/**
 * Home (CCB-S6-035): what needs the operator, and how she is doing. It replaces the dashboard.
 *
 * The first section is read from `panel/attention.ts`: requests waiting for approval,
 * failures, things withheld, a backup that did not run. Every line leads to the page where
 * it is settled, and when nothing is waiting the page says so in words rather than by being
 * empty.
 */

import type { FastifyInstance } from 'fastify';
import { recentAudit } from '../../db/audit.js';
import { recentUnknownScopes } from '../../capture/scope-diagnostics.js';
import { html, page, type SafeHtml } from '../html.js';
import { readAttention } from '../panel/attention.js';
import { status } from '../status.js';
import type { ViewContext } from '../server.js';
import { auditTarget, auditWords } from '../panel/audit-words.js';
import { decide } from './public-names.js';
import { atWork, flash, fmtDate, linkButton, pageHead, row, section, statusTile, statusTiles, table, tag, truncate } from './ui.js';

function stateTag(): SafeHtml {
  switch (status.botState) {
    case 'running':
      return tag('running', 'on');
    case 'failed':
      return tag('failed', 'warn');
    case 'starting':
      return atWork('starting');
    default:
      return tag(status.botState, 'off');
  }
}

export function registerHome(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { ok?: string; error?: string } }>('/home', async (req, reply) => {
    const { lines, stats } = await readAttention(ctx.db, {
      legalPages: ctx.interaction.get().legalPages,
      fileAlertHours: ctx.settings.get().fileAlertHours,
      backupStatusPath: ctx.cfg.backupStatusPath,
    });
    const audit = await recentAudit(ctx.db, 10);
    const leftOut = recentUnknownScopes(8);

    const needs = html`<section class="sec" id="needs-you" data-section="Needs you" aria-label="Needs you">
      <div class="bn">
        <div class="bnm">
          <h2 class="bh">
            Needs you${lines.length > 0 ? html`: <span data-attention-count>${String(lines.length)}</span>` : ''}
          </h2>
          <p class="sp">What waits for a decision or did not work, with the way to it.</p>
        </div>
      </div>
      ${lines.length === 0
        ? html`<div class="rw" data-attention-none>
            <div class="rl rl-wide">
              <span class="rn">Nothing is waiting for you</span>
              <span class="rh"
                >No request to approve, no report, nothing withheld, no failure, and the last backup ran.</span
              >
            </div>
          </div>`
        : lines.map(
            (line) => html`<div class="rw" id="need-${line.id}" data-attention="${line.id}">
              <div class="rl rl-wide">
                <span class="rn"><span class="dot" aria-hidden="true"></span><span>${line.title}</span></span>
                <span class="rh" style="padding-left:18px">${line.text}</span>
              </div>
              ${line.proposal === undefined ? '' : decide(line.proposal, req.session?.csrfToken ?? '', 'home')}
              ${linkButton(line.href, line.action)}
            </div>`,
          )}
    </section>`;

    const tiles = statusTiles([
      statusTile(
        'Messages recorded',
        String(stats.totalMessages),
        stats.deletedMessages > 0 ? `${String(stats.deletedMessages)} of them deleted` : 'None deleted',
      ),
      statusTile('Published', String(stats.publishedMessages), 'Public on the stream right now'),
      statusTile(
        'Members who agreed',
        String(stats.consentActive),
        stats.consentRevoked > 0 ? `${String(stats.consentRevoked)} withdrew` : 'Nobody withdrew',
      ),
      statusTile(
        'Last recorded',
        fmtDate(status.lastCapturedAt ?? stats.lastSentAt),
        stats.mediaPending > 0 ? `${String(stats.mediaPending)} file(s) still arriving` : 'No file still arriving',
      ),
    ]);

    const state = section({
      title: 'Her state',
      id: 'state',
      purpose: 'Whether she is running, and which rooms each bot is in.',
      scope: 'all',
      rows: [
        row({
          label: 'State',
          hint: status.botError ?? 'What the running process says about itself.',
          control: stateTag(),
        }),
        ...(status.groups.length === 0
          ? [row({ label: 'Rooms', hint: 'No room is known yet.' })]
          : status.groups.map((g) =>
              row({
                label: g.bot,
                id: `rooms-${String(status.groups.indexOf(g))}`,
                hint:
                  g.current.length > 0
                    ? `In ${g.current.join(', ')}.${g.endedCount > 0 ? ` ${String(g.endedCount)} ended membership(s) are not counted.` : ''}`
                    : `In no room.${g.endedCount > 0 ? ` ${String(g.endedCount)} ended membership(s) are not counted.` : ''}`,
                control: html`<a class="tb" href="/publishing/archive/rooms">Rooms and bots</a>`,
              }),
            )),
        row({ label: 'Running since', hint: 'When this process started.', control: html`<span>${fmtDate(status.startedAt)}</span>` }),
      ],
    });

    const kinds = section({
      title: 'Messages by kind',
      id: 'kinds',
      purpose: 'Everything recorded, counted by what it is.',
      scope: 'all',
      body:
        stats.byType.length > 0
          ? html`<div class="cb" style="display:flex;flex-wrap:wrap;gap:8px">
              ${stats.byType.map((t) => tag(`${t.type}: ${String(t.count)}`))}
            </div>`
          : html`<div class="cb mut">No message has been recorded yet.</div>`,
    });

    const failures = section({
      title: 'Failures',
      id: 'failures',
      purpose: 'What went wrong since she started. The list is kept in memory and is empty after a restart.',
      scope: 'all',
      body:
        status.recentErrors.length > 0
          ? table(
              ['When', 'What'],
              status.recentErrors.slice(0, 12).map(
                (e) => html`<tr>
                  <td style="white-space:nowrap">${fmtDate(e.at)}</td>
                  <td>${truncate(e.message, 240)}</td>
                </tr>`,
              ),
              480,
            )
          : html`<div class="cb mut">None since she started.</div>`,
    });

    const scopes =
      leftOut.length > 0
        ? section({
            title: 'Left out for an unknown reason',
            id: 'left-out',
            purpose:
              'Messages whose place in the chat the panel does not recognise. They were not recorded. This is not a leak; a new kind of chat or a damaged message is the likely cause.',
            scope: 'all',
            body: table(
              ['When', 'Kind of place', 'Group'],
              leftOut.map(
                (s) => html`<tr>
                  <td style="white-space:nowrap">${fmtDate(new Date(s.at).toISOString())}</td>
                  <td><code>${s.scopeType}</code></td>
                  <td>${s.groupId !== null ? String(s.groupId) : ''}</td>
                </tr>`,
              ),
              420,
            ),
          })
        : '';

    const changes = section({
      title: 'Last changes in the panel',
      id: 'changes',
      purpose: 'The ten newest entries of the record of what was changed here, and by whom.',
      scope: 'all',
      body:
        audit.length > 0
          ? table(
              ['When', 'What', 'On', 'Who'],
              audit.map(
                (a) => html`<tr>
                  <td style="white-space:nowrap">${fmtDate(a.at)}</td>
                  <td title="${a.action}">${auditWords(a.action)}</td>
                  <td class="mut" title="${a.target ?? ''}">${auditTarget(a.target)}</td>
                  <td class="mut">${a.actor}</td>
                </tr>`,
              ),
              560,
            )
          : html`<div class="cb mut">Nothing has been changed yet.</div>`,
    });

    reply.type('text/html');
    return page({
      title: 'Home',
      active: 'home',
      csrfToken: req.session?.csrfToken ?? '',
      body: html`${pageHead('home')}${flash(req.query)}${needs}${tiles}${state}${kinds}${failures}${scopes}${changes}`,
    });
  });
}
