/**
 * Publishing, Archive, Messages: everything recorded, and taking a message off the website.
 *
 * Filters: kind, on the website, deleted, time range. Thumbnails for images. The
 * actions plug into `moderation_state` ('rejected' removes a message
 * from the published set via the publish views) and `deleted`; every action is
 * audited. The filter is a GET form and works with no script.
 */

import type { FastifyInstance } from 'fastify';
import {
  browseMessages,
  getAdminMessage,
  publishReasons,
  type MessageFilters,
} from '../../db/admin-queries.js';
import { writeAudit } from '../../db/audit.js';
import { setDeletedById, setModerationState } from '../../db/messages.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import { asks, type Question } from '../panel/ask.js';
import { typeIcon } from '../icons.js';
import type { ViewContext } from '../server.js';
import { fromField, zoneName } from '../panel/clock.js';
import { fmtDate, notice, pageHead, section, table, tag, truncate, symbolFor } from './ui.js';

const PAGE_SIZE = 25;
const MAX_PAGE = 1_000_000;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;

/** True when the value matches the shape AND is a real calendar date/time. */
function validDateTime(v: string): boolean {
  if (!DATETIME_RE.test(v)) return false;
  // Parse as UTC and require the components to round-trip (rejects 2026-02-30 etc.).
  const iso = v.length === 10 ? `${v}T00:00:00Z` : `${v.length === 16 ? `${v}:00` : v}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return d.toISOString().slice(0, v.length) === v;
}
/** Sanitized filter query string (only ever built from validated parts). */
const BACK_RE = /^\?[A-Za-z0-9=&%_.:-]*$/;

interface MessagesQuery {
  type?: string;
  published?: string;
  deleted?: string;
  since?: string;
  until?: string;
  page?: string;
  flash?: string;
  /** Deep-link to a single message id (from the report queue, CCB-S2-009). */
  id?: string;
}

/** What the page says after an action (whitelisted codes). */
const FLASH_MESSAGES: Record<string, string> = {
  takedown: 'Taken off the website. The message stays in the archive.',
  restore: 'Allowed again. It is public if its author agreed and you approved.',
  delete: 'Marked as deleted. It is not published.',
  undelete: 'No longer marked as deleted. It is public if its author agreed and you approved.',
  nochange: 'Nothing changed: the message was already in that state.',
};

function parseFilters(q: MessagesQuery): MessageFilters {
  const page = Math.min(MAX_PAGE, Math.max(1, Number.parseInt(q.page ?? '1', 10) || 1));
  const f: MessageFilters = { page, pageSize: PAGE_SIZE };
  if (q.type && ['text', 'image', 'video', 'voice', 'link', 'file'].includes(q.type)) {
    f.type = q.type;
  }
  if (q.published === 'yes' || q.published === 'no') f.published = q.published;
  if (q.deleted === 'yes' || q.deleted === 'no') f.deleted = q.deleted;
  if (q.since && validDateTime(q.since)) f.since = q.since;
  if (q.until && validDateTime(q.until)) f.until = q.until;
  if (q.id && /^\d+$/.test(q.id)) f.id = Number.parseInt(q.id, 10);
  return f;
}

function filterQueryString(f: MessageFilters, page: number): string {
  const parts: string[] = [];
  if (f.type) parts.push(`type=${f.type}`);
  if (f.published) parts.push(`published=${f.published}`);
  if (f.deleted) parts.push(`deleted=${f.deleted}`);
  if (f.since) parts.push(`since=${encodeURIComponent(f.since)}`);
  if (f.until) parts.push(`until=${encodeURIComponent(f.until)}`);
  parts.push(`page=${page}`);
  return `?${parts.join('&')}`;
}

function select(name: string, current: string | undefined, options: [string, string][]): SafeHtml {
  return html`<span class="fw"
    ><select name="${name}" class="fd">
      ${options.map(
        ([value, label]) =>
          html`<option value="${value}" ${value === (current ?? '') ? raw('selected') : ''}>${label}</option>`,
      )}
    </select></span
  >`;
}

/**
 * The admin thumbnail.
 *
 * Addressed BY MESSAGE ID, never by media path (CCB-S3-013 §4). The console used
 * to mount the whole media tree with `@fastify/static` and link straight at the
 * file, which meant a quarantined item's bytes stayed readable to any admin
 * session: deletion was blocked, access was not. `/media/msg/:id` resolves the
 * path itself and refuses anything quarantined, so the check cannot be skipped by
 * knowing a filename.
 */
export function mediaCell(m: {
  id: number;
  type: string;
  mediaPath: string | null;
  mediaMime: string | null;
  mediaError: string | null;
  /** Set when retention removed the file (CCB-S5-054, D-241). */
  contentSweptAt?: string | null;
}): SafeHtml {
  // BEFORE every other branch, because a tombstone matches the "missing" one exactly: no
  // path, no error, a media type. Marking a deliberate erasure amber as though the receipt
  // had failed is the defect the dashboard count had, one surface further on.
  if (m.contentSweptAt) return tag('removed', 'off');
  // An SVG is a document and not a picture here: it is not shown, only kept.
  if (m.mediaPath && m.mediaMime?.startsWith('image/') && m.mediaMime !== 'image/svg+xml') {
    const src = `/media/msg/${String(m.id)}`;
    return html`<a href="${src}" target="_blank" rel="noopener" class="pb-thumb"
      ><img src="${src}" alt="The picture as it was sent" loading="lazy" width="48" height="48"
    /></a>`;
  }
  if (m.mediaPath) return tag('stored');
  if (m.mediaError) return tag('not received', 'warn');
  if (['image', 'video', 'voice', 'file'].includes(m.type)) return tag('missing', 'warn');
  return html``;
}

/**
 * A POST that does one thing to one item, as a small button.
 *
 * `red` is a step that takes something away (amber outline), `green` the step that settles
 * the item (white), `slate` anything else. `confirm` asks first, in the button's place.
 */
export function actionButton(
  label: string,
  action: string,
  csrf: string,
  back: string,
  tone: 'red' | 'slate' | 'green',
  confirm?: Question,
): SafeHtml {
  const cls = tone === 'red' ? 'b3' : tone === 'green' ? 'b1' : 'b2';
  return html`<form method="post" action="${action}" class="admin-action-form">
    <input type="hidden" name="_csrf" value="${csrf}" />
    <input type="hidden" name="back" value="${back}" />
    <button type="submit" class="bt bt-s ${cls}" ${asks(confirm)}>
      ${symbolFor(label)}${label}
    </button>
  </form>`;
}

const KIND_OPTIONS: [string, string][] = [
  ['', 'Any kind'],
  ['text', 'Text'],
  ['image', 'Picture'],
  ['video', 'Video'],
  ['voice', 'Voice message'],
  ['link', 'Link'],
  ['file', 'File'],
];

export function registerMessages(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: MessagesQuery }>('/publishing/archive', async (req, reply) => {
    const f = parseFilters(req.query);
    // The fields are filled in the browser's time; the query counts in UTC.
    const utc = (value: string | undefined): string | undefined => fromField(value ?? '')?.toISOString().slice(0, 19);
    const since = utc(f.since);
    const until = utc(f.until);
    const { since: _s, until: _u, ...rest } = f;
    const { messages, total } = await browseMessages(ctx.db, { ...rest, ...(since ? { since } : {}), ...(until ? { until } : {}) });
    const csrf = req.session?.csrfToken ?? '';
    const back = filterQueryString(f, f.page);
    const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

    // Own-key guard: an inherited key (?flash=constructor/toString/…) must not
    // resolve to an Object.prototype member (a truthy non-string → render crash).
    const flashText =
      req.query.flash && Object.hasOwn(FLASH_MESSAGES, req.query.flash)
        ? FLASH_MESSAGES[req.query.flash]
        : undefined;
    const flashBanner = flashText ? notice('ok', flashText) : null;

    const filtered = Boolean(f.type || f.published || f.deleted || f.since || f.until);

    const find = section({
      title: 'Find messages',
      id: 'find',
      purpose:
        `Narrow the list below. Times are in your browser's time zone (${zoneName()}). Nothing here changes a message; it only chooses which ones are listed.`,
      scope: 'all',
      body: html`<form method="get" action="/publishing/archive" class="pb-filter">
        <label>
          <span>Kind</span>
          ${select('type', f.type, KIND_OPTIONS)}
        </label>
        <label>
          <span>On the website</span>
          ${select('published', f.published, [
            ['', 'Either'],
            ['yes', 'Public now'],
            ['no', 'Not public'],
          ])}
        </label>
        <label>
          <span>Deleted</span>
          ${select('deleted', f.deleted, [
            ['', 'Either'],
            ['no', 'Not deleted'],
            ['yes', 'Deleted'],
          ])}
        </label>
        <label>
          <span>Sent from</span>
          <span class="fw"><input class="fd" type="datetime-local" name="since" value="${f.since ?? ''}" /></span>
        </label>
        <label>
          <span>Sent until</span>
          <span class="fw"><input class="fd" type="datetime-local" name="until" value="${f.until ?? ''}" /></span>
        </label>
        <div class="pb-filter-go">
          <button type="submit" class="bt b1">${symbolFor('Filter')}Filter</button>
          ${filtered || f.id ? html`<a href="/publishing/archive" class="tb">Show all</a>` : ''}
        </div>
      </form>`,
    });

    const rows = messages.map((m) => {
      const actions: SafeHtml[] = [];
      // Moderation axis: "Take off the website" only makes sense for a message that is
      // actually published (else it silently sets a hidden 'rejected' state on a
      // message that was never on the archive). "Allow again" clears a prior takedown.
      if (m.moderationState === 'rejected') {
        actions.push(actionButton('Allow again', `/messages/${m.id}/restore`, csrf, back, 'slate'));
      } else if (m.published) {
        actions.push(actionButton('Take off the website', `/messages/${m.id}/takedown`, csrf, back, 'slate'));
      }
      // Deletion axis: in-group deletions cannot be undone (a member deleted it);
      // only admin-initiated deletions offer the way back.
      if (m.groupDeleted) {
        // no delete/undelete control: it stays excluded from publishing
      } else if (m.deleted) {
        actions.push(actionButton('Undo deleted', `/messages/${m.id}/undelete`, csrf, back, 'slate'));
      } else {
        actions.push(actionButton('Mark deleted', `/messages/${m.id}/delete`, csrf, back, 'slate'));
      }
      const reasons = publishReasons(m);
      // A picture that is stored is shown small, left of the text. Every other state of a file
      // (stored, not received, missing) is a word beside the kind. A message whose content
      // retention removed says so once, in place of the text, and is never marked as a fault.
      const hasThumb = !m.contentSweptAt && m.mediaPath !== null && (m.mediaMime?.startsWith('image/') ?? false);
      return html`<tr id="message-${String(m.id)}">
        <td class="mut pb-nowrap" data-l="Sent">${fmtDate(m.sentAt)}</td>
        <td data-l="From">
          <div class="pb-strong">
            ${m.senderDisplayName === '' ? html`<span class="mut">name removed</span>` : m.senderDisplayName}
          </div>
          <div class="mut sm pb-mono" title="${m.senderMemberId}">${truncate(m.senderMemberId, 16)}</div>
        </td>
        <td class="pb-textcell">
          <div class="pb-preview">
            ${hasThumb ? mediaCell(m) : ''}
            <div class="pb-grow">
              <div class="pb-kind sm">
                ${typeIcon(m.type)} ${m.type} ${hasThumb || m.contentSweptAt ? '' : mediaCell(m)}
              </div>
              <div>
                ${m.contentSweptAt
                  ? tag(`content removed ${fmtDate(m.contentSweptAt)}`, 'off')
                  : m.textBody
                    ? truncate(m.textBody, 140)
                    : html`<span class="mut">no text</span>`}
              </div>
              ${m.mediaError
                ? html`<div class="sm pb-amber">File not received: ${truncate(m.mediaError, 80)}</div>`
                : null}
            </div>
          </div>
        </td>
        <td>
          ${m.published
            ? tag('public', 'on')
            : html`<div class="pb-state">
                ${tag('not public', 'off')}
                <span class="mut sm">${reasons.join(', ')}</span>
              </div>`}
        </td>
        <td>
          ${m.groupDeleted && actions.length === 0
            ? html`<span class="mut sm">Deleted in the group by its author. Nothing to do.</span>`
            : html`<div class="pb-acts pb-stack">${actions}</div>`}
        </td>
      </tr>`;
    });

    const pager = html`<div class="sa pb-pager">
      <span class="mut"
        >${String(total)} message${total === 1 ? '' : 's'}, page ${String(f.page)} of ${String(lastPage)}</span
      >
      <span class="pb-acts">
        ${f.page > 1
          ? html`<a class="bt bt-s b2" href="/publishing/archive${filterQueryString(f, f.page - 1)}">Newer</a>`
          : null}
        ${f.page < lastPage
          ? html`<a class="bt bt-s b2" href="/publishing/archive${filterQueryString(f, f.page + 1)}">Older</a>`
          : null}
      </span>
    </div>`;

    const list = section({
      title: 'Messages',
      id: 'messages',
      purpose: html`Everything recorded, newest first. A message is public only if its author asked and you
        approved; the column "On the website" says why one is not.
        <a href="/publishing">How publishing works</a>. "Take off the website" hides one message and keeps it in
        the archive. "Mark deleted" excludes it as if it had been deleted. Both can be undone here; a message its
        author deleted in the group cannot.`,
      scope: 'all',
      body: html`${f.id
        ? notice(
            'plain',
            `Showing message ${String(f.id)} only`,
            'You came here from a report or a hold.',
            html`<a class="bt bt-s b2" href="/publishing/archive">Show all messages</a>`,
          )
        : ''}
      ${rows.length > 0
        ? html`<div class="pb-cards">
            ${table(['Sent', 'From', 'Message', 'On the website', 'What you can do'], rows, 760)}
          </div>`
        : html`<div class="cb mut">No message matches. <a href="/publishing/archive">Show all</a>.</div>`}
      ${pager}`,
    });

    reply.type('text/html');
    return page({
      title: 'Archive',
      active: 'publishing:archive',
      csrfToken: csrf,
      body: html`${pageHead('publishing:archive', { tab: 'messages' })}${flashBanner}${find}${list}`,
    });
  });

  /** Shared implementation for the audited moderation actions. */
  async function moderationAction(
    req: { params: { id: string }; body: unknown; session: { username: string } | null },
    reply: {
      redirect: (url: string) => unknown;
      code: (c: number) => { send: (b: unknown) => unknown };
    },
    action: 'takedown' | 'restore' | 'delete' | 'undelete',
  ): Promise<unknown> {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return reply.code(400).send({ error: 'bad id' });

    const message = await getAdminMessage(ctx.db, id);
    if (!message) return reply.code(404).send({ error: 'message not found' });

    // An in-group deletion is the member's decision and can never be undone into
    // publication (briefing §5) — the admin console must not be able to restore it.
    if (action === 'undelete' && message.groupDeleted) {
      return reply.code(409).send({ error: 'message was deleted in-group; cannot be restored' });
    }

    let changed = false;
    switch (action) {
      case 'takedown':
        changed = await setModerationState(ctx.db, id, 'rejected');
        break;
      case 'restore':
        changed = await setModerationState(ctx.db, id, 'none');
        break;
      case 'delete':
        changed = await setDeletedById(ctx.db, id, true);
        break;
      case 'undelete':
        changed = await setDeletedById(ctx.db, id, false);
        break;
    }

    if (changed) {
      await writeAudit(
        ctx.db,
        req.session?.username ?? 'unknown',
        `message.${action}`,
        `message:${id}`,
        {
          senderMemberId: message.senderMemberId,
          type: message.type,
          sentAt: message.sentAt,
          wasPublished: message.published,
        },
      );
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const back = typeof body['back'] === 'string' && BACK_RE.test(body['back']) ? body['back'] : '';
    // Flash confirmation so the operator SEES the result (the derived `published`
    // state may not change — e.g. a message with no member consent — which
    // otherwise makes a working action look inert).
    const flash = changed ? action : 'nochange';
    const sep = back.includes('?') ? '&' : '?';
    return reply.redirect(`/publishing/archive${back}${sep}flash=${flash}`);
  }

  app.post<{ Params: { id: string } }>('/messages/:id/takedown', (req, reply) =>
    moderationAction(req, reply, 'takedown'),
  );
  app.post<{ Params: { id: string } }>('/messages/:id/restore', (req, reply) =>
    moderationAction(req, reply, 'restore'),
  );
  app.post<{ Params: { id: string } }>('/messages/:id/delete', (req, reply) =>
    moderationAction(req, reply, 'delete'),
  );
  app.post<{ Params: { id: string } }>('/messages/:id/undelete', (req, reply) =>
    moderationAction(req, reply, 'undelete'),
  );
}
