/**
 * Deleting in SimpleX what the archive emptied, as a job (CCB-S6-072, D-345).
 *
 * A job and not a part of the sweep: SimpleX may be starting or stopped at midnight, and then it is
 * tried again. Counting changes nothing. The payload says what is to be done and names nobody.
 */

import { lastCoreTidy, tidyCore } from '../../archive/core-tidy.js';
import { getRetentionSettings } from '../../archive/retention.js';
import { CoreDeleteUnavailableError, coreTidyPort } from '../../bot/core-delete.js';
import type { Queryable } from '../../db/pool.js';
import { status } from '../../web/status.js';
import { enqueueJob } from '../store.js';
import { PermanentJobError, type JobHandler } from '../types.js';

export const CORE_TIDY_JOB = 'core.tidy';

/** Look only; delete now because somebody pressed it; or what the settings say, after midnight. */
export type CoreTidyWhat = 'count' | 'delete' | 'night';

export async function enqueueCoreTidy(db: Queryable, what: CoreTidyWhat): Promise<void> {
  await enqueueJob(db, CORE_TIDY_JOB, { idempotencyKey: `core.tidy:${what}`, lane: 'bulk', maxAttempts: 8, payload: { what } });
}

/** Whether one is under way or waiting, for the page. */
export async function coreTidyPending(db: Queryable): Promise<boolean> {
  const { rows } = await db.query(`SELECT 1 FROM jobs WHERE type = $1 AND state IN ('queued','running') LIMIT 1`, [CORE_TIDY_JOB]);
  return rows.length > 0;
}

export function makeCoreTidyHandler(db: Queryable): JobHandler {
  return async (payload) => {
    const what = payload['what'];
    if (what !== 'count' && what !== 'delete' && what !== 'night') throw new PermanentJobError('core.tidy: the payload does not say what is to be done.');
    const port = coreTidyPort();
    if (port === null) throw new CoreDeleteUnavailableError();
    const settings = await getRetentionSettings(db);
    // For ever again: the limits that were set are taken off, once.
    const limitsStand = ((await lastCoreTidy(db))?.privateChats ?? 0) > 0;
    const messages = what === 'count' ? 'count' : what === 'delete' || settings.core ? 'delete' : 'leave';
    const privateDays = what !== 'night' || (settings.privateDays === 0 && !limitsStand) ? null : settings.privateDays;
    if (messages === 'leave' && privateDays === null) return;
    try {
      const report = await tidyCore({ db, port, messages, privateDays });
      if (messages !== 'count' && (report.refused > 0 || report.privateFailed > 0)) {
        status.error(
          `SimpleX still holds ${String(report.refused)} emptied message(s) it did not delete, and the limit of ` +
            `${String(report.privateFailed)} private chat(s) could not be set. It is tried again the next night.`,
        );
      }
    } catch (err) {
      status.error(`What the archive emptied could not be deleted in SimpleX: ${err instanceof Error ? err.message : String(err)}. It is tried again.`);
      throw err;
    }
  };
}
