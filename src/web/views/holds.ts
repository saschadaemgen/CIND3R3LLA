/**
 * Publishing, Reports and holds, Evidence holds (CCB-S3-013 Part B; its place and look
 * CCB-S6-035). Operator-only, behind the existing
 * auth, CSRF and step-up guards.
 *
 * Three outcomes, each audited:
 *
 *   RELEASE  - no issue found. The hold lifts, and any deletion the member asked
 *              for while it was held runs by itself.
 *   DESTROY  - the operator removes it now, through the same destruction path a
 *              member's delete uses.
 *   ESCALATE - preserved for a legal process: segregated, and not deletable by
 *              any path, including this page.
 *
 * TWO RULES THIS VIEW ENFORCES TWICE OVER, in the markup AND in the handler,
 * following the `group_deleted` precedent in the Messages browser:
 *
 *  1. **Destroy is never offered for a hash-match quarantine.** Destroying such an
 *     item would eliminate the evidence, which is the opposite of the obligation.
 *     The briefing asks for this to be impossible in the interface, not merely
 *     discouraged, so the button is absent AND the route refuses with 409.
 *  2. **Restore is never offered for something destroyed.** There is nothing to
 *     restore, and offering it would imply otherwise.
 *
 * The CSAM source has no producer yet (screening is a later track), but the
 * mechanism is built and tested now so the hook has somewhere to attach.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { destroyMessage, destructionBlockedBy } from '../../archive/destroy.js';
import { getAdminMessage } from '../../db/admin-queries.js';
import { writeAudit } from '../../db/audit.js';
import { liveHold, listHolds, resolveHold, type HoldListRow } from '../../db/holds.js';
import { withTransaction } from '../../db/pool.js';
import { log } from '../../log.js';
import { enqueueDestructionFor } from '../../queue/jobs/destruction.js';
import { quarantineMedia, releaseQuarantinedMedia } from '../../media/quarantine.js';
import { status } from '../status.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { actionButton } from './messages.js';
import { fmtDate, notice, pageHead, row, section, tag, textLink, truncate } from './ui.js';

const VIEWS = ['live', 'resolved'] as const;
type HoldView = (typeof VIEWS)[number];

const BACK_RE = /^\?view=(live|resolved)$/;

const HOLD_FLASH: Record<string, string> = {
  release: 'Hold released. Any deletion the member asked for will now run.',
  destroy: 'Content destroyed and the hold closed.',
  escalate: 'Escalated and segregated. It cannot be destroyed by any path now.',
  gone: 'That hold no longer exists.',
  refused: 'That outcome is not available for this hold.',
  failed: 'The destruction did not complete. Nothing was removed; see the logs.',
  'segregation-failed':
    'The escalation was NOT applied: this item’s media could not be moved out of the served ' +
    'media store, so segregating it would not have been true. See the logs.',
};

/** The flash codes that say something did NOT happen. */
const WARN_FLASH: ReadonlySet<string> = new Set(['gone', 'refused', 'failed', 'segregation-failed']);

/** How a hold ended, in plain words. */
const OUTCOME_WORDS: Record<string, string> = {
  release: 'released',
  destroy: 'destroyed',
  escalate: 'escalated',
  expired: 'ran out',
};

/** Where this page is read. Its forms still post to `/holds/...`. */
const HOLDS = '/publishing/reports/holds';

/** Days before expiry at which the operator is warned, so a hold lapses by decision. */
const EXPIRY_WARN_DAYS = 7;

function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
}

export function registerHolds(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { view?: string; flash?: string } }>(HOLDS, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const view: HoldView = VIEWS.includes(req.query.view as HoldView)
      ? (req.query.view as HoldView)
      : 'live';
    const back = `?view=${view}`;
    const flashKey = req.query.flash ?? '';
    // Own-key guard, as on the reports queue: a crafted ?flash=constructor would
    // otherwise resolve an inherited prototype member and 500 the render.
    const flash = Object.hasOwn(HOLD_FLASH, flashKey) ? HOLD_FLASH[flashKey] : '';

    const holds = await listHolds(ctx.db, view);
    const rows = await Promise.all(
      holds.map(async (h) => ({ h, m: await getAdminMessage(ctx.db, h.messageId) })),
    );
    const expiringSoon = holds.filter((h) => {
      const d = daysUntil(h.expiresAt);
      return h.state === 'active' && d !== null && d <= EXPIRY_WARN_DAYS;
    }).length;
    const holdDays = ctx.settings.get().holdDays;

    const list = section({
      title: 'Evidence holds',
      id: 'holds',
      // The first subtitle of this page said "a hold never hides content and never publishes
      // it", which is true of report-holds only: a csam or escalated hold DOES withhold
      // publication and relocates the bytes to quarantine (migration 022). A page
      // that overstates a guarantee for two of the kinds it lists is the
      // D-212 class (CCB-S5-063).
      purpose: html`Content kept from being destroyed while a report of illegal content is looked at. Every
        hold puts off erasure. A hold from a report changes nothing else. A hold from a screening match, or
        one you escalated, also keeps the item off the website and moves its files into quarantine.
        A report holds an item for ${String(holdDays)} days; that time is set under
        <a href="/system/settings#reports-of-illegal-content">System, Settings</a>.`,
      scope: 'all',
      rows: [
        row({
          label: 'What you can decide',
          id: 'outcomes',
          wideText: true,
          hint: html`<strong>Release:</strong> nothing wrong. The hold ends, and a deletion the member asked for
            meanwhile runs by itself. <strong>Destroy:</strong> the content is removed now, the same way a
            member's own delete removes it. Never offered for a screening match: that would remove the
            evidence. <strong>Escalate:</strong> kept for a legal process, moved out of reach, and from
            then on not deletable by any path, this page included.`,
        }),
      ],
      body: html`<nav class="pb-pick" aria-label="Which holds">
          <span class="mut">Show</span>
          ${VIEWS.map(
            (v) =>
              html`<a href="${HOLDS}?view=${v}" ${v === view ? raw('aria-current="true"') : ''}
                >${v === 'live' ? 'In force' : 'Ended'}</a
              >`,
          )}
        </nav>
        ${rows.length === 0
          ? html`<div class="cb mut" data-none>
              ${view === 'live' ? 'Nothing is held right now.' : 'No hold has ended yet.'}
            </div>`
          : rows.map(({ h, m }) => holdCard(h, m?.textBody ?? null, m?.type ?? null, csrf, back))}`,
    });

    reply.type('text/html');
    return page({
      title: 'Evidence holds',
      active: 'publishing:reports',
      csrfToken: csrf,
      body: html`${pageHead('publishing:reports', { tab: 'holds' })}
      ${flash ? notice(WARN_FLASH.has(flashKey) ? 'warn' : 'ok', flash) : ''}
      ${expiringSoon > 0 && view === 'live'
        ? notice(
            'warn',
            `${String(expiringSoon)} hold${expiringSoon === 1 ? '' : 's'} end within ${String(EXPIRY_WARN_DAYS)} days`,
            'When a hold runs out it is released by itself, and a deletion the member asked for runs. Decide them, so that they end by decision and not by being forgotten.',
          )
        : ''}
      ${list}`,
    });
  });

  async function outcome(
    req: FastifyRequest<{ Params: { holdId: string } }>,
    reply: FastifyReply,
    action: 'release' | 'destroy' | 'escalate',
  ): Promise<unknown> {
    const holdId = Number.parseInt(req.params.holdId, 10);
    if (!Number.isInteger(holdId) || holdId < 1) return reply.code(400).send({ error: 'bad id' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    const back =
      typeof body['back'] === 'string' && BACK_RE.test(body['back']) ? body['back'] : '?view=live';
    const user = req.session?.username ?? 'unknown';

    const holds = await listHolds(ctx.db, 'live');
    const hold = holds.find((h) => h.id === holdId);
    if (!hold) return reply.redirect(`${HOLDS}${back}&flash=gone`);

    // Rule 1, server side. The UI omits the control; this refuses it outright, so
    // a stale page, a replayed form or a crafted POST cannot destroy evidence.
    if (action === 'destroy' && hold.source === 'csam') {
      log.warn(
        `Holds: refused a destroy on hash-match hold ${holdId}; only release or escalate apply.`,
      );
      return reply.code(409).redirect(`${HOLDS}${back}&flash=refused`);
    }
    // AN ESCALATION IS TERMINAL. Guarding only `destroy` here was a hole: RELEASE
    // on an escalated hold would have moved it to 'released', which satisfies the
    // DB trigger, and the release branch then enqueues the member's deferred
    // destruction. Two operators and one stale tab would have destroyed exactly
    // the evidence the escalation existed to preserve.
    //
    // So nothing lifts an escalation. Releasing it needs a deliberate,
    // audited de-escalation that does not exist yet, and must not be reachable by
    // a button that reads "Release".
    if (hold.state === 'escalated') {
      log.warn(
        `Holds: refused '${action}' on escalated hold ${holdId}; an escalation is not reversible here.`,
      );
      return reply.code(409).redirect(`${HOLDS}${back}&flash=refused`);
    }

    const messageId = hold.messageId;

    if (action === 'destroy') {
      // The operator destroys through the SAME path a member's delete uses, so
      // there is one destruction implementation and one set of guarantees.
      //
      // BOTH STEPS SHARE ONE TRANSACTION. The hold must be resolved before the
      // delete, because the DB trigger would otherwise refuse it, but doing that
      // on the pool would autocommit: a destruction that then failed would leave
      // the item BOTH undestroyed and no longer protected, with the hold reading
      // "Released (destroy)" for content that still exists. Inside one
      // transaction, a failure rolls the release back with it and the hold stands.
      try {
        await withTransaction(async (tx) => {
          const resolved = await resolveHold(tx, holdId, 'destroy', user);
          if (!resolved) throw new Error('hold was resolved by someone else');
          await destroyMessage(tx, ctx.cfg.mediaRoot, messageId, ctx.cfg.quarantineRoot);
        });
      } catch (err) {
        log.error(
          `Holds: operator destroy of message ${messageId} failed; the hold is unchanged: ` +
            `${err instanceof Error ? err.message : String(err)}`,
        );
        return reply.redirect(`${HOLDS}${back}&flash=failed`);
      }
      // Identifiers only. The audit records that a destruction happened, never the
      // content it destroyed.
      await writeAudit(ctx.db, user, 'hold.destroy', `message:${messageId}`, {
        holdId,
        source: hold.source,
      });
      return reply.redirect(`${HOLDS}${back}&flash=destroy`);
    }

    if (action === 'escalate') {
      // SEGREGATION IS PHYSICAL, and it happens BEFORE the state changes.
      //
      // "Not deletable by any path" was only ever half the requirement; the other
      // half is that nobody can read it in normal operation, and a database state
      // cannot deliver that while the admin console can still fetch the bytes.
      // So the files leave MEDIA_ROOT first: if the move fails, the hold stays
      // exactly as it was and the operator is told, rather than the item being
      // marked escalated while its bytes are still being served.
      try {
        await quarantineMedia(ctx.db, ctx.cfg.mediaRoot, ctx.cfg.quarantineRoot, messageId);
      } catch (err) {
        log.error(
          `Holds: could not segregate media for message ${messageId}; the escalation was not applied: ` +
            `${err instanceof Error ? err.message : String(err)}`,
        );
        return reply.redirect(`${HOLDS}${back}&flash=segregation-failed`);
      }
    }

    const resolved = await resolveHold(ctx.db, holdId, action, user);
    // Scoped to a live hold, so a double-submitted button resolves nothing a
    // second time and writes no duplicate audit row.
    if (!resolved) return reply.redirect(`${HOLDS}${back}&flash=gone`);

    if (action === 'release' && hold.source === 'csam') {
      // A hash match released as a false positive gets its bytes back, so the item
      // behaves normally again. Failure here is loud but does not undo the release:
      // the content is readable-by-nobody until it is fixed, which is the safe way
      // round for this one.
      try {
        await releaseQuarantinedMedia(ctx.db, ctx.cfg.mediaRoot, ctx.cfg.quarantineRoot, messageId);
      } catch (err) {
        status.error(
          `Hold ${holdId} on message ${messageId} was released but its quarantined media could not ` +
            `be moved back. The item is public again with its media missing: ` +
            `${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    await writeAudit(ctx.db, user, `hold.${action}`, `message:${messageId}`, {
      holdId,
      source: hold.source,
      destructionPending: hold.destructionPending,
    });

    if (action === 'release') {
      // "When the hold is released or expires, the queued deletion runs
      // automatically. The member must not have to ask twice."
      await enqueueDestructionFor(messageId);
    }
    return reply.redirect(`${HOLDS}${back}&flash=${action}`);
  }

  app.post<{ Params: { holdId: string } }>('/holds/:holdId/release', (req, reply) =>
    outcome(req, reply, 'release'),
  );
  app.post<{ Params: { holdId: string } }>('/holds/:holdId/destroy', (req, reply) =>
    outcome(req, reply, 'destroy'),
  );
  app.post<{ Params: { holdId: string } }>('/holds/:holdId/escalate', (req, reply) =>
    outcome(req, reply, 'escalate'),
  );

  /** Whether one message is currently protected, for the Messages browser. */
  app.get<{ Params: { messageId: string } }>('/holds/state/:messageId', async (req, reply) => {
    const id = Number.parseInt(req.params.messageId, 10);
    if (!Number.isInteger(id) || id < 1) return reply.code(400).send({ error: 'bad id' });
    const hold = await liveHold(ctx.db, id);
    const blocked = await destructionBlockedBy(ctx.db, id);
    return reply.send({ held: hold !== null, state: hold?.state ?? null, blocked });
  });
}

function holdCard(
  h: HoldListRow,
  text: string | null,
  type: string | null,
  csrf: string,
  back: string,
): SafeHtml {
  const days = daysUntil(h.expiresAt);
  const expiry =
    h.state === 'escalated'
      ? tag('never ends', 'warn')
      : h.expiresAt === null
        ? tag('no end date', 'warn')
        : days !== null && days <= EXPIRY_WARN_DAYS
          ? tag(`ends in ${String(days)} day(s)`, 'warn')
          : tag(`ends ${fmtDate(h.expiresAt)}`);

  const live = h.state === 'active' || h.state === 'escalated';
  return html`
    <div class="pb-item" data-hold="${String(h.id)}">
      <div class="pb-head">
        <span class="pb-mono mut">message:${String(h.messageId)}</span>
        ${h.source === 'csam' ? tag('screening match', 'warn') : tag('report of illegal content')}
        ${h.state === 'escalated' ? tag('escalated', 'warn') : ''}
        ${h.state === 'released' ? tag(`ended (${OUTCOME_WORDS[h.outcome ?? ''] ?? h.outcome ?? ''})`, 'off') : ''}
        ${live ? expiry : ''}
        ${h.destructionPending ? tag('member asked for deletion', 'warn') : ''}
        <span class="mut sm">${String(h.reportCount)} report(s) of illegal content</span>
      </div>
      <p class="pb-line">
        ${type ? tag(type) : ''}
        ${text ? truncate(text, 240) : html`<span class="mut">No text to show.</span>`}
      </p>
      ${h.destructionPending
        ? html`<p class="pb-line pb-amber">
            This member has asked for this content to be destroyed. It is already hidden from the public
            archive. Releasing the hold runs that deletion; escalating blocks it for good.
          </p>`
        : ''}
      ${live
        ? html`<div class="pb-acts">
            ${h.state === 'active'
              ? actionButton('Release', `/holds/${String(h.id)}/release`, csrf, back, 'green')
              : ''}
            <!-- Rule 1: no destroy control for a hash match, and none once escalated. -->
            ${h.source === 'csam' || h.state === 'escalated'
              ? ''
              : actionButton(
                  'Destroy',
                  `/holds/${String(h.id)}/destroy`,
                  csrf,
                  back,
                  'red',
                  {
                    ask: 'Destroy this content now? It cannot be brought back.',
                    yes: 'Yes, destroy it',
                    done: 'Destroyed',
                  },
                )}
            ${h.state === 'active'
              ? actionButton(
                  'Escalate',
                  `/holds/${String(h.id)}/escalate`,
                  csrf,
                  back,
                  'slate',
                  {
                    ask: 'Escalate this hold? It can never be released or destroyed from this panel afterwards.',
                    yes: 'Yes, escalate it',
                    done: 'Escalated',
                  },
                )
              : ''}
            ${textLink(`/publishing/archive?id=${String(h.messageId)}`, 'Open in Messages')}
          </div>`
        : html`<p class="pb-line mut sm">
            Ended ${h.resolvedAt ? fmtDate(h.resolvedAt) : ''} by ${h.resolvedBy ?? 'unknown'}.
          </p>`}
      ${h.state === 'escalated'
        ? html`<p class="pb-line mut sm">
            Escalated: nothing in this panel lifts it or deletes it.
          </p>`
        : ''}
      ${h.source === 'csam' && live
        ? html`<p class="pb-line pb-amber">
            A screening match cannot be destroyed here. Destroying it would remove the evidence. Release it
            only after a verified false match, or escalate it.
          </p>`
        : ''}
    </div>
  `;
}
