/**
 * The list of public names in this process (CCB-S6-074, D-360): which entries hold now, and that whoever
 * carries one of the names is told before it does.
 *
 * HOW THEY ARE TOLD. Privately and by nobody else's eyes in the group: a direct message where one is
 * possible, otherwise the thread a member has with the admins. Never into the group, because that would
 * show who is meant. Then a day, in which they can object. Where no private message arrives, the entry
 * waits, and the page asks the operator to tell them.
 *
 * AN ENTRY RESTS as soon as somebody new carries its name, until they know. Somebody can make it rest by
 * taking the name. That costs an answer about an artist, and the other way round it would cost a member.
 */

import { forgetOtherGroups, holds, listPublicNames, noteChecked, noteTold, setCarriers, type Carrier, type ListedName } from '../db/public-names.js';
import { forgetWhoLeft, memberKnows, noteDecisionTold, untoldDecisions } from '../db/name-proposals.js';
import type { Queryable } from '../db/pool.js';
import { decisionText } from '../interaction/own-name.js';
import { carries, type PublicName } from '../interaction/public-names.js';
import { log } from '../log.js';

export interface RoomMember {
  memberId: string;
  groupMemberId: number;
  contactId?: number | undefined;
  name: string;
}
export interface Room {
  botProfileId: number;
  groupId: number;
  groupName: string;
  members: readonly RoomMember[];
}

/** What the running core can say and do. Null where nothing runs. */
export interface RoomsPort {
  /** Every group of every bot with who is in it now. Throws where it cannot be read. */
  rooms(): Promise<Room[]>;
  tell(to: { botProfileId: number; groupId: number; member: RoomMember; text: string }): Promise<boolean>;
  /** Can she write to a member of this group privately, whoever it is? Left out: nobody can say. */
  mayTell?(botProfileId: number, groupId: number): Promise<boolean>;
  /** In the language this bot answers in by default. */
  lang(botProfileId: number): string;
}

const AGAIN_MS = 5 * 60_000;
const FAILED_AGAIN_MS = 6 * 60 * 60_000;

let kept: { db: Queryable; names: readonly ListedName[] } | null = null;
let changes = 0;
export function publicNamesChanged(): void {
  changes++;
  kept = null;
}

/** The whole list, read once and after every change. Where it cannot be read nothing is public. */
async function theList(db: Queryable): Promise<readonly ListedName[]> {
  if (kept?.db === db) return kept.names;
  try {
    // A list that was being read while somebody took their name back is not kept.
    const at = changes;
    const names = await listPublicNames(db);
    if (at === changes) kept = { db, names };
    return names;
  } catch (error) {
    log.warn(`Public names could not be read, so no name is taken for one (${error instanceof Error ? error.message : String(error)}).`);
    return [];
  }
}

/** The entries that hold at this moment. */
export async function publicNamesNow(db: Queryable, now: number): Promise<readonly PublicName[]> {
  return (await theList(db)).filter((e) => holds(e, now)).map(({ id, name, meaning, about }) => ({ id, name, meaning, about }));
}

export function publicNameNotice(entry: PublicName, lang: string): string {
  return lang.toLowerCase().startsWith('de')
    ? `Eine Nachricht nur an dich, weil du hier einen Namen trägst, den man auch öffentlich kennt: ${entry.name} (${entry.meaning}). ` +
        'Das Admin-Team möchte, dass ich darüber sprechen kann. Ab morgen um diese Zeit gilt: Meint jemand im Gespräch mit mir offensichtlich den öffentlichen Namen, darf er an mein KI-Modell und an die Websuche gehen, immer zusammen mit dem Gebiet. ' +
        'Für dich bleibt alles, wie es ist: Wer du bist, was du schreibst, Erwähnungen von dir und Antworten an dich bleiben verborgen. Ich suche nichts über dich und sage nichts über dich, auch nicht, ob du etwas damit zu tun hast. ' +
        'Möchtest du das nicht, schreib es den Admins dieser Gruppe über "Chat mit Admins". Nur sie können den Namen wieder herausnehmen.'
    : `A message for you alone, because the name you use here is also known in public: ${entry.name} (${entry.meaning}). ` +
        'The admin team would like me to be able to talk about that one. From this time tomorrow on: where somebody who talks to me plainly means the public name, it may go to my AI model and to the web search, always together with the field. ' +
        'For you everything stays as it is: who you are, what you write, mentions of you and replies to you stay hidden. I look nothing up about you and say nothing about you, and not whether you have anything to do with it. ' +
        'If you do not want this, write it to the admins of this group in "Chat with admins". Only they can take the name off again.';
}

/** Who carries this name now. */
export function carriersIn(name: string, rooms: readonly Room[]): (Omit<Carrier, 'entryId' | 'toldAt' | 'toldHow' | 'failedAt'> & { member: RoomMember })[] {
  return rooms.flatMap((r) =>
    r.members.filter((m) => carries(m.name, name)).map((m) => ({ botProfileId: r.botProfileId, groupId: r.groupId, groupName: r.groupName, memberId: m.memberId, member: m })),
  );
}

export class PublicNameKeeper {
  private at = 0;
  private running: Promise<void> | null = null;
  constructor(private readonly db: Queryable, private readonly port: RoomsPort, private readonly now: () => number = Date.now) {}

  rooms(): Promise<Room[]> {
    return this.port.rooms();
  }

  /** Every few minutes, and at once after a change on the page. */
  run(atOnce = false): Promise<void> {
    if (this.running !== null) return atOnce ? this.running.then(() => this.run(true)) : this.running;
    if (!atOnce && this.now() - this.at < AGAIN_MS) return Promise.resolve();
    this.at = this.now();
    this.running = this.look()
      .catch((error: unknown) => {
        // The chat was not there yet. It is looked at with the next turn and not in five minutes.
        this.at = 0;
        throw error;
      })
      .finally(() => {
        this.running = null;
        publicNamesChanged();
      });
    return this.running;
  }

  /** Is there a look going on at this moment? */
  working(): boolean {
    return this.running !== null;
  }

  /** May she promise somebody of this group a private message? */
  async mayTell(botProfileId: number, groupId: number): Promise<boolean> {
    return (await this.port.mayTell?.(botProfileId, groupId).catch(() => false)) ?? false;
  }

  private async anythingToDo(entries: number): Promise<boolean> {
    return entries > 0 || (await this.db.query('SELECT 1 FROM cinderella_public_name_proposals LIMIT 1')).rows.length > 0;
  }

  private async look(): Promise<void> {
    const entries = await listPublicNames(this.db);
    if (!(await this.anythingToDo(entries.length))) return;
    const rooms = await this.port.rooms();
    // A core that hosts nobody says nothing about who carries a name.
    if (rooms.length === 0) return;
    for (const r of rooms) await forgetWhoLeft(this.db, { botProfileId: r.botProfileId, groupId: r.groupId, members: r.members.map((m) => m.memberId) });
    for (const entry of entries) {
      const found = carriersIn(entry.name, rooms);
      await setCarriers(this.db, entry.id, found, rooms);
      await forgetOtherGroups(this.db, entry.id, rooms);
      // Before the first look ends, so that nobody is told what they asked for themselves.
      await memberKnows(this.db, entry, new Date(this.now()));
      await noteChecked(this.db, entry.id, new Date(this.now()));
    }
    const toldNow = new Set<string>();
    for (const entry of await listPublicNames(this.db)) {
      // One that was taken back is told to nobody.
      if (entry.takenBackAt !== null) continue;
      for (const c of entry.carriers) {
        if (c.toldAt !== null || (c.failedAt !== null && this.now() - Date.parse(c.failedAt) < FAILED_AGAIN_MS)) continue;
        const member = rooms.find((r) => r.botProfileId === c.botProfileId && r.groupId === c.groupId)?.members.find((m) => m.memberId === c.memberId);
        if (member === undefined) continue;
        // Two of her in one room see the same member. One message is enough.
        const already = entry.carriers.some((o) => o !== c && o.memberId === c.memberId && o.toldAt !== null) || toldNow.has(`${String(entry.id)}:${c.memberId}`);
        const delivered = already || await this.port.tell({ botProfileId: c.botProfileId, groupId: c.groupId, member, text: publicNameNotice(entry, this.port.lang(c.botProfileId)) }).catch(() => false);
        if (delivered) toldNow.add(`${String(entry.id)}:${c.memberId}`);
        await noteTold(this.db, c, new Date(this.now()), delivered);
        // Without the name: the log is no place where a member is connected with one.
        log.info(`Public names: a member who carries a listed name ${delivered ? 'was told privately' : 'could not be told privately'} (group ${String(c.groupId)}).`);
      }
    }
    await this.tellDecisions(rooms);
  }

  /** Whoever proposed their own name hears what became of it, after a yes and after a no (CCB-S6-079). */
  private async tellDecisions(rooms: readonly Room[]): Promise<void> {
    const at = new Date(this.now());
    const open = await untoldDecisions(this.db, at);
    if (open.length === 0) return;
    const names = await listPublicNames(this.db);
    for (const p of open) {
      const member = rooms.find((r) => r.botProfileId === p.botProfileId && r.groupId === p.groupId)?.members.find((m) => m.memberId === p.memberId);
      const entry = names.find((e) => e.id === p.entryId);
      const text = decisionText({ confirmed: p.state === 'confirmed', name: p.name, meaning: p.entryMeaning ?? p.meaning, inUse: entry !== undefined && holds(entry, this.now()) }, p.lang ?? this.port.lang(p.botProfileId));
      const arrived = member !== undefined && (await this.port.tell({ botProfileId: p.botProfileId, groupId: p.groupId, member, text }).catch(() => false));
      await noteDecisionTold(this.db, p.id, at, arrived);
      if (!arrived) log.warn(`Public names: the decision about a proposed name could not be told privately (group ${String(p.groupId)}). It is tried again.`);
    }
  }
}

let current: PublicNameKeeper | null = null;
export function setPublicNameKeeper(k: PublicNameKeeper | null): void {
  current = k;
}
export const publicNameKeeper = (): PublicNameKeeper | null => current;
