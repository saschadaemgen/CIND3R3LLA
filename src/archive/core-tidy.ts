/**
 * What the archive emptied, deleted in SimpleX as well (CCB-S6-072, D-345).
 *
 * SimpleX keeps a database of its own beside the archive. Its time limit is no way to clean it: it
 * takes public posts along with the rest, and after that a reaction or a moderator's deletion of
 * such a post reaches nobody. So exactly the messages the archive has emptied are deleted there,
 * one by one, after each night's emptying. Only on this machine: nothing is sent, and nobody's
 * phone changes.
 *
 * ── WHICH, AS AN ALLOW-LIST (D-201) ──────────────────────────────────────────
 *
 * {@link EMPTIED} names what may go. The mark `content_swept_at` alone would nearly do, because the
 * sweep sets it under the same conditions. It is asked again, all of it, because a report or a hold
 * can come later, and because what is deleted here comes back from nowhere.
 *
 * ── AND ONLY THE MESSAGE ITSELF ──────────────────────────────────────────────
 *
 * The number a message has in SimpleX is good for one membership and one database. So each is looked
 * at first and deleted only if it carries the same shared id. One that is not there is done as well.
 */

import type { Queryable } from '../db/pool.js';
import { getSetting, setSetting } from '../db/settings.js';
import { originalsAreSafe } from '../bot/originals.js';
import type { CoreTidyPort } from '../bot/core-delete.js';
import { log } from '../log.js';

/** One predicate over `messages m`. Every clause is a permission that has to hold. */
export const EMPTIED = `
      m.content_swept_at IS NOT NULL
  AND m.core_erased_at IS NULL
  AND m.shared_msg_id IS NOT NULL
  AND m.moderation_state = 'none'
  AND NOT EXISTS (SELECT 1 FROM published_messages p WHERE p.id = m.id)
  AND NOT EXISTS (SELECT 1 FROM publication_requests q
                   WHERE q.member_id = m.sender_member_id AND q.state IN ('asking','pending','approved')
                     AND ((q.kind = 'standing' AND m.sent_at >= q.requested_at) OR q.message_id = m.id))
  AND NOT EXISTS (SELECT 1 FROM evidence_holds h WHERE h.message_id = m.id)
  AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.message_id = m.id)
  AND NOT EXISTS (SELECT 1 FROM pending_destructions d WHERE d.message_id = m.id)
`;

export const CORE_TIDY_KEY = 'coreTidy';
const AT_A_TIME = 50;

export interface CoreTidyReport {
  at: string;
  messages: 'count' | 'delete' | 'leave';
  /** Emptied messages that were looked for, and how many of them SimpleX still held. */
  looked: number;
  found: number;
  deleted: number;
  /** Still there: the number is another message's, or SimpleX refused. */
  otherMessage: number;
  refused: number;
  /** Private chats with her that now have the limit, and those where it could not be set. */
  privateChats: number;
  privateFailed: number;
}

export async function lastCoreTidy(db: Queryable): Promise<CoreTidyReport | null> {
  return ((await getSetting(db, CORE_TIDY_KEY)) as CoreTidyReport | undefined) ?? null;
}

/** Emptied messages that SimpleX may still hold, and those that may not be deleted there. */
export async function waitingInCore(db: Queryable): Promise<{ waiting: number; kept: number }> {
  const { rows } = await db.query<{ waiting: string; kept: string }>(
    `SELECT count(*) FILTER (WHERE ${EMPTIED})::text AS waiting,
            count(*) FILTER (WHERE NOT (${EMPTIED}))::text AS kept
       FROM messages m WHERE m.content_swept_at IS NOT NULL AND m.core_erased_at IS NULL`,
  );
  return { waiting: Number(rows[0]?.waiting ?? 0), kept: Number(rows[0]?.kept ?? 0) };
}

interface Row {
  id: string;
  group_id: string;
  group_msg_id: string;
  shared_msg_id: string;
}

export async function tidyCore(deps: {
  db: Queryable;
  port: CoreTidyPort;
  messages: 'count' | 'delete' | 'leave';
  /** Days a private chat is kept, 0 for ever, null to leave the private chats alone. */
  privateDays: number | null;
  now?: () => Date;
}): Promise<CoreTidyReport> {
  const { db, port } = deps;
  const report: CoreTidyReport = {
    at: (deps.now?.() ?? new Date()).toISOString(),
    messages: deps.messages,
    looked: 0, found: 0, deleted: 0, otherMessage: 0, refused: 0, privateChats: 0, privateFailed: 0,
  };
  // SimpleX deletes the file at the path it holds for a message. It must be a copy by now.
  if (deps.messages !== 'count' && !(await originalsAreSafe(db))) {
    throw new Error('her own files are still within reach of SimpleX, so nothing is deleted there');
  }

  const { rows } = await db.query<Row>(
    `SELECT m.id, m.group_id, m.group_msg_id, m.shared_msg_id FROM messages m WHERE ${EMPTIED} ORDER BY m.group_id, m.id`,
  );
  const wanted = deps.messages === 'leave' ? [] : rows;
  for (const groupId of new Set(wanted.map((r) => Number(r.group_id)))) {
    const all = wanted.filter((r) => Number(r.group_id) === groupId);
    for (let i = 0; i < all.length; i += AT_A_TIME) {
      const part = all.slice(i, i + AT_A_TIME);
      const seen = await port.look(groupId, part.map((r) => ({ itemId: Number(r.group_msg_id), sharedMsgId: r.shared_msg_id })));
      const of = (what: string): Row[] => part.filter((r) => seen.get(Number(r.group_msg_id)) === what);
      const same = of('same');
      report.looked += part.length;
      report.found += same.length + of('other').length;
      report.otherMessage += of('other').length;
      report.refused += of('unknown').length;
      if (deps.messages === 'count') continue;

      // Asked once more, straight before: something may have been reported while we looked.
      const { rows: still } = await db.query<{ id: string }>(
        `SELECT m.id FROM messages m WHERE m.id = ANY($1::bigint[]) AND ${EMPTIED}`,
        [same.map((r) => r.id)],
      );
      const may = new Set(still.map((r) => String(r.id)));
      const go = same.filter((r) => may.has(String(r.id)));
      const gone = go.length === 0 ? new Set<number>() : await port.erase(groupId, go.map((r) => Number(r.group_msg_id)));
      const deleted = go.filter((r) => gone.has(Number(r.group_msg_id)));
      report.deleted += deleted.length;
      report.refused += go.length - deleted.length;
      await db.query(
        'UPDATE messages SET core_erased_at = now() WHERE id = ANY($1::bigint[]) AND content_swept_at IS NOT NULL',
        [[...deleted, ...of('gone')].map((r) => r.id)],
      );
    }
  }

  const before = await lastCoreTidy(db);
  if (deps.privateDays === null) {
    report.privateChats = before?.privateChats ?? 0;
    report.privateFailed = before?.privateFailed ?? 0;
  } else {
    const done = await port.limitPrivateChats(deps.privateDays * 86_400);
    report.privateChats = done.set;
    report.privateFailed = done.failed;
  }
  await setSetting(db, CORE_TIDY_KEY, report);
  log.info('SimpleX: emptied messages were looked for.', { ...report });
  return report;
}
