/**
 * Whether the files she sends arrive (CCB-S5-044 follow-up, D-224).
 *
 * 205 outbound files once sat unoffered in the core's `new` state with every
 * send command green, discovered only by querying the core's SQLite by hand.
 * This section is the standing answer: the watcher's counts and the last few
 * outcomes. It stands on Publishing, Media safety.
 */

import { html, type SafeHtml } from '../html.js';
import { factList, fmtDate, section, table, tag } from './ui.js';
import { fileDeliverySnapshot, type FileDeliveryOutcome } from '../../bot/file-log.js';

/** What the watcher calls an outcome, in plain words. A new outcome does not compile until it is named. */
const OUTCOME_WORDS: Record<FileDeliveryOutcome, string> = {
  complete: 'arrived',
  stuck: 'stuck, not delivered',
  transferring: 'still uploading',
  'send-error': 'transfer failed',
  'send-warning': 'slow, still trying',
  cancelled: 'cancelled',
  missing: 'the sent message is no longer there',
};

/** The outcomes that mean the file did not arrive. */
const NOT_DELIVERED: ReadonlySet<FileDeliveryOutcome> = new Set(['stuck', 'send-error']);

export function fileDeliverySection(): SafeHtml {
  const fd = fileDeliverySnapshot();
  const trouble = fd.counts.stuck + fd.counts.sendError;
  return section({
    title: 'Files she sends',
    id: 'file-delivery',
    purpose:
      'A song, a picture from a channel, anything she sends with a file. Sending is not arriving: the chat core uploads afterwards, and a file that never leaves reports nothing by itself. So every send is checked again a few minutes later, and one that never started uploading, or is still uploading twenty minutes on, is listed here as stuck and on Home as a failure. Counted since she started.',
    scope: 'all',
    body: html`<div class="cb">
        ${factList([
          ['Sends watched', String(fd.counts.watched)],
          ['Arrived', String(fd.counts.complete)],
          [
            'Stuck, not delivered',
            fd.counts.stuck > 0 ? html`<span class="pb-amber">${String(fd.counts.stuck)}</span>` : '0',
          ],
          [
            'Transfer failed',
            fd.counts.sendError > 0 ? html`<span class="pb-amber">${String(fd.counts.sendError)}</span>` : '0',
          ],
          ['Slow, still trying', String(fd.counts.sendWarning)],
        ])}
      </div>
      ${fd.entries.length === 0
        ? html`<div class="cb mut">No send has been checked yet since she started.</div>`
        : table(
            ['When', 'What happened', 'Group', 'File'],
            fd.entries.slice(0, 10).map(
              (e) => html`<tr>
                <td class="mut pb-nowrap">${fmtDate(e.at)}</td>
                <td>
                  ${NOT_DELIVERED.has(e.outcome) ? tag(OUTCOME_WORDS[e.outcome], 'warn') : OUTCOME_WORDS[e.outcome]}
                </td>
                <td class="mut">${e.groupId !== null ? String(e.groupId) : ''}</td>
                <td>${e.label}${e.detail ? html`<span class="mut">, ${e.detail}</span>` : ''}</td>
              </tr>`,
            ),
            520,
          )}
      ${trouble > 0
        ? html`<p class="cb mut sm">
            A stuck file was not delivered, and a failed transfer was not either. Sending it again is the remedy.
            Each stuck file is also listed on <a href="/home#failures">Home</a>.
          </p>`
        : ''}`,
  });
}

/** The name this had before the panel's new structure. Nothing imports it any more. */
export const fileDeliveryCard = fileDeliverySection;
