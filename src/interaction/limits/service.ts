/**
 * The topics and the contacts of this process (CCB-S6-068). Read once, and again after every change on the
 * page, so that an answer never waits for it and never finds less than the page shows.
 *
 * WHERE THE DATABASE CANNOT BE READ THE SHIPPED TOPICS HOLD. A crisis is met without it; only a contact is
 * missing then, and that is reported.
 */

import type { Queryable } from '../../db/pool.js';
import { limitsSettings, listContacts, listTopics, type LimitsSettings } from '../../db/limits.js';
import { log } from '../../log.js';
import { status } from '../../web/status.js';
import type { HelpContact } from './contacts.js';
import { topicsFrom, type Topic } from './topics.js';

export interface Limits {
  topics: readonly Topic[];
  contacts: readonly HelpContact[];
  settings: LimitsSettings;
}

const SHIPPED: Limits = { topics: topicsFrom([]), contacts: [], settings: { tell: false, months: 6 } };
let kept: { db: Queryable; limits: Limits } | null = null;

export async function limitsNow(db: Queryable): Promise<Limits> {
  if (kept?.db === db) return kept.limits;
  try {
    const [topics, contacts, settings] = await Promise.all([listTopics(db), listContacts(db), limitsSettings(db)]);
    kept = { db, limits: { topics, contacts, settings } };
    return kept.limits;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    log.error(`Limits and help could not be read; the shipped topics hold and no contact can be given: ${why}`);
    status.error(`Help contacts could not be read, so she can name none: ${why}`);
    return SHIPPED;
  }
}
/** After a change on the page. */
export function limitsChanged(): void {
  kept = null;
}
