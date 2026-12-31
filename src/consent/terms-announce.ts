/**
 * She tells each group once that the terms are new (CCB-S6-071, D-347).
 *
 * What is to be said was written with the version, one row for each group. A row is marked as begun
 * BEFORE it is sent. A process that dies in between leaves it begun, and whether it was said is then
 * looked up in the chat itself. So it is said once: never twice after a restart, and never not at all.
 * Where the chat cannot tell, she says nothing more and the panel says that.
 */

import type { RawItem } from '../adapter/types.js';
import { recordBotReply } from '../capture/bot-message.js';
import type { Queryable } from '../db/pool.js';
import { listAnnouncements, markAnnouncement, type Announcement } from '../db/terms.js';
import type { LegalPages } from '../interaction/legal-pages.js';
import { log } from '../log.js';
import { status } from '../web/status.js';
import { tellsOfClaude } from './terms.js';

export type Found = { item: RawItem } | 'no' | 'unknown';

export interface TermsPort {
  /** Whether this bot can say anything at the moment. */
  ready(botProfileId: number): boolean;
  send(botProfileId: number, groupId: number, text: string): Promise<readonly RawItem[]>;
  /** Her own message with these words since then. `no`: there is none. `unknown`: it cannot be told. */
  find(botProfileId: number, groupId: number, text: string, since: string): Promise<Found>;
}

export interface TermsAnnouncerDeps {
  db: Queryable;
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>;
  port: TermsPort;
  legalPages: (botProfileId: number) => LegalPages;
  /** Whether Claude words her answers. Only then the message is the notice of D-337 as well. */
  claudeAnswers: () => boolean;
}

export class TermsAnnouncer {
  /** One at a time for each group, whoever asks for it. */
  private readonly running = new Map<string, Promise<boolean>>();

  constructor(private readonly deps: TermsAnnouncerDeps) {}

  /** Everything that still waits. A failure is tried again with the next call. */
  async run(): Promise<void> {
    for (const a of await listAnnouncements(this.deps.db, { open: true })) await this.once(a);
  }

  /**
   * Before she would tell a group about Claude by herself. `said`: the group was told of both in one
   * message. `waits`: that message is due and could not go out, so nothing may be sent to Claude yet.
   */
  async before(botProfileId: number, groupId: number): Promise<'nothing' | 'said' | 'waits'> {
    const due = (await listAnnouncements(this.deps.db, { open: true })).find(
      (a) => a.botProfileId === botProfileId && a.groupId === groupId && this.isTheNotice(a),
    );
    if (due === undefined) return 'nothing';
    return (await this.once(due)) ? 'said' : 'waits';
  }

  private isTheNotice(a: Announcement): boolean {
    return this.deps.claudeAnswers() && tellsOfClaude(a.text, this.deps.legalPages(a.botProfileId), a.lang);
  }

  private once(a: Announcement): Promise<boolean> {
    const key = `${String(a.version)}:${String(a.botProfileId)}:${String(a.groupId)}`;
    const already = this.running.get(key);
    if (already) return already;
    const mine = this.say(a)
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        log.error(`Terms: the announcement for group ${String(a.groupId)} failed: ${message}`);
        status.error(`The new terms could not be announced in "${a.groupName}"; it is tried again: ${message}`);
        return false;
      })
      .finally(() => this.running.delete(key));
    this.running.set(key, mine);
    return mine;
  }

  private async say(a: Announcement): Promise<boolean> {
    const { db, port } = this.deps;
    if (!port.ready(a.botProfileId)) return false;
    let items: readonly RawItem[] | null = null;
    if (a.state === 'sending') {
      const found = await port.find(a.botProfileId, a.groupId, a.text, a.beganAt ?? new Date(0).toISOString());
      if (found === 'unknown') {
        await markAnnouncement(db, a, ['sending'], 'unclear');
        status.error(
          `It cannot be told whether the new terms were announced in "${a.groupName}". Look into the group; she does not say it again by herself.`,
        );
        return false;
      }
      if (found !== 'no') items = [found.item];
    }
    if (items === null) {
      if (!(await markAnnouncement(db, a, [a.state], 'sending'))) return false;
      items = await port.send(a.botProfileId, a.groupId, a.text);
    }
    await markAnnouncement(db, a, ['sending'], 'sent');
    if (this.isTheNotice(a)) {
      await db.query(
        `INSERT INTO cinderella_outside_notices (bot_profile_id, group_id, provider) VALUES ($1, $2, 'anthropic')
         ON CONFLICT (bot_profile_id, group_id, provider) DO NOTHING`,
        [a.botProfileId, a.groupId],
      );
    }
    log.info(`Terms: version ${String(a.version)} was announced in group ${String(a.groupId)}.`);
    try {
      // Among her own messages, as consent talk, which is never public.
      await this.deps.transaction((tx) => recordBotReply(tx, items, a.text, { category: 'consent', lang: a.lang }, ''));
    } catch (err) {
      log.warn(`Terms: the announcement could not be archived: ${err instanceof Error ? err.message : String(err)}`);
    }
    return true;
  }
}

/** The one of this process. The panel is built before the bots start, and reads it from here. */
let current: TermsAnnouncer | null = null;
export function setTermsAnnouncer(a: TermsAnnouncer | null): void {
  current = a;
}
export const termsAnnouncer = (): TermsAnnouncer | null => current;
