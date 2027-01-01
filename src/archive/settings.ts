/**
 * Archive publication settings (CCB-S3-007) — the operator's decision about
 * Cinderella's OWN messages, persisted under the `archive` key of the generic
 * `settings` table and edited in the admin console.
 *
 * These are deliberately not consent settings, and this file writes nothing to the
 * `consent` table. She is not a member giving consent; she is the operator's agent,
 * and the operator decides whether her side of a conversation is archived. Consent
 * keeps meaning exactly what it meant before: a member's own decision about their
 * own words.
 *
 * NOTHING HERE GATES ANYTHING BY ITSELF. The values are read by the SQL views in
 * migration 013 (`bot_publish_settings`), which is what keeps publication derived:
 * flipping a switch here changes what the public sees on the next read, everywhere
 * at once, with no backfill and no stored per-message flag to go stale. The
 * defaults below are duplicated in that view; `verify:admin-views` asserts the two
 * agree, so they cannot drift apart unnoticed.
 */

import { getSetting, setSetting } from '../db/settings.js';
import type { Queryable } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';

/**
 * What kind of reply this was. The handler that produces a reply declares its
 * category, so a new plugin's replies arrive classified rather than defaulting
 * into the archive unclassified.
 */
export const REPLY_CATEGORIES = [
  'consent',
  'price',
  'search',
  'status',
  'help',
  'notUnderstood',
  'nickname',
  'disambiguation',
  // CCB-S4-027: free conversation, where the model wrote the words itself rather than
  // rephrasing a decision the application had already made. Its own category because it
  // is its own kind of content, and an operator switching it must not also be switching
  // "I did not understand you".
  'conversation',
  // CCB-S4-037: an answer built from web search results. Its own category for the same
  // reason and a sharper one: this is the only reply kind whose content originated
  // OUTSIDE the group, so an operator deciding whether it belongs in a consent-first
  // public archive is making a different decision from the rest of these.
  'lookup',
  // CCB-S5-032: a channel post the bridge forwarded into the group. The content is the
  // operator's own announcement, forwarded verbatim with an application-written
  // attribution; no member consent is involved on either side, which is exactly why it
  // is its own switch rather than riding on any of the above.
  'bridge',
  // CCB-S5-044: a track, audiobook, documentary or spot she played into the group -
  // her own message carrying the operator's own content, captioned with the track's
  // title. Its own switch because playing music into a room and publishing that the
  // room heard music are separate decisions.
  'music',
] as const;
export type ReplyCategory = (typeof REPLY_CATEGORIES)[number];
/**
 * What a reply of hers is stored as. `private` is her answer to a serious message (CCB-S6-068, D-357): it is
 * in no list and has no switch, so nothing can make it public.
 */
export type ReplyKind = ReplyCategory | 'private';

/**
 * What kind of instruction a MEMBER's message was (CCB-S3-009 §2).
 *
 * Note the opposite default from `ReplyCategory`: an unclassified message of
 * hers is excluded, an unclassified message of a member's is published. Her
 * words need a reason to be public; an opted-in member's words need a reason not
 * to be.
 */
export const MEMBER_CATEGORIES = [
  'price',
  'search',
  'status',
  'help',
  'consent',
  'confirmation',
  'nickname',
  'disambiguation',
] as const;
export type MemberCategory = (typeof MEMBER_CATEGORIES)[number];
/** The same for a member's message: public only when its author asks for exactly this one afterwards. */
export type MemberKind = MemberCategory | 'private';

/** Operator-facing description of each member category. */
export const MEMBER_CATEGORY_LABELS: Record<MemberCategory, { label: string; help: string }> = {
  price: { label: 'Price questions', help: 'A member asking what something is worth.' },
  search: { label: 'Search requests', help: 'A member asking what the group has said about something.' },
  status: { label: 'Status questions', help: 'A member asking what she keeps for them.' },
  help: { label: 'Help requests', help: 'A member asking what she can do.' },
  consent: {
    label: 'Consent commands',
    help: 'Excluded by default: /publish, /unpublish and their spoken forms are the mechanics of the consent system, not conversation.',
  },
  confirmation: {
    label: 'Confirmation answers',
    help: 'Excluded by default: a bare "yes" to a consent prompt is a button press, not something said.',
  },
  nickname: {
    label: 'Nickname-only messages',
    help: 'Excluded by default: "cindy?" on its own carries nothing for a reader.',
  },
  disambiguation: {
    label: 'Disambiguation answers',
    help: 'Excluded by default: a bare number answering "which did you mean?" is meaningless without the list.',
  },
};

/** What to do when one of her messages names a member who has not opted in. */
export const MENTION_GUARDS = ['redact', 'withhold'] as const;
export type MentionGuard = (typeof MENTION_GUARDS)[number];

export interface ArchiveSettings {
  /**
   * Master switch for publishing her own messages. On by default (CCB-S3-007 §1):
   * a conversation with one side missing is the problem this feature exists to fix.
   */
  publishBotMessages: boolean;
  /**
   * How a reply naming a member who has not opted in is handled. `redact` keeps
   * the sentence and replaces the name; `withhold` drops the message entirely.
   */
  mentionGuard: MentionGuard;
  /** Per-category publication. A category missing here is treated as excluded. */
  categories: Record<ReplyCategory, boolean>;
  /**
   * Which kinds of MEMBER instruction are archived (CCB-S3-009). These gate a
   * member's own words, so they only ever narrow what consent already allows.
   */
  memberCategories: Record<MemberCategory, boolean>;
  /**
   * ALWAYS TRUE, and no longer a setting (CCB-S6-035, D-300).
   *
   * It was a switch (CCB-S3-011 §1), and the comment that stood here said that
   * switching it off stopped new cleaned copies being made. That stopped being so
   * with D-288 and D-298: every published file is cleaned or withheld, whatever
   * this held, and nothing on the capture or media path read it any more. Its one
   * remaining effect was to hide the words "Metadata removed" beside a file that
   * HAD been cleaned, so the switch changed no file and made the page say less
   * than was true. The switch is gone from the panel, and a stored `false` is
   * read as `true`, so a deployment that had it off gets the label back rather
   * than keeping a state nothing can change any more.
   *
   * The field stays because the public pages take it as `stripOn`.
   */
  stripMediaMetadata: true;
}

/**
 * TWO OF THESE DEFAULTS DEPART FROM THE BRIEFING, and deliberately.
 *
 * CCB-S3-007 §3 lists "Status results" and "Price and search answers" as publish.
 * That table classifies replies by kind; it could not see what the strings
 * actually contain, and two of them carry member data that consent never covered:
 *
 *   status       "I keep {total} of your messages. {public} of them shine
 *                publicly, the rest rest quietly here with me."
 *                → publishes how many messages a member has that are NOT public.
 *                A member who never opted in has a private total, and this would
 *                put it on the web with a timestamp beside it.
 *
 *   searchResult "{query} matches {n} of this group's public messages."
 *                → {query} is up to 200 characters typed by the member. Publishing
 *                it republishes their words under her byline, with no consent
 *                anywhere in the path. It also made her answer itself a search
 *                hit, so asking twice returned a larger number the second time.
 *                That second effect is gone since CCB-S5-027: the count excludes
 *                her own rows outright, so switching this category ON no longer
 *                changes the arithmetic. The consent argument stands and is the
 *                reason it still ships EXCLUDED.
 *
 * Both therefore ship EXCLUDED, and both stay switchable exactly as the briefing
 * requires — the operator can publish them, with the help text saying what they
 * are agreeing to. `help` is excluded as boilerplate she repeats.
 *
 * What remains on by default is her genuinely two-sided material: consent
 * confirmations (name-guarded) and price answers.
 */
export const DEFAULT_ARCHIVE: ArchiveSettings = {
  publishBotMessages: true,
  mentionGuard: 'redact',
  stripMediaMetadata: true,
  // The briefing's table. Everything a member actually SAID publishes; the
  // consent mechanics and one-word answers do not.
  memberCategories: {
    price: true,
    search: true,
    status: true,
    help: true,
    consent: false,
    confirmation: false,
    nickname: false,
    disambiguation: false,
  },
  categories: {
    consent: true,
    price: true,
    search: false,
    status: false,
    help: false,
    notUnderstood: false,
    nickname: false,
    disambiguation: false,
    // Excluded by default, and the default matters more here than elsewhere: this is
    // the only category whose text the application did not decide.
    conversation: false,
    // Excluded by default for a stronger version of the same reason (CCB-S4-037): the
    // words are the model's AND the material behind them came from outside the group
    // entirely. A consent-first archive of what members said is not the obvious home for
    // a summary of somebody else's web page, so this is a deliberate opt-in.
    lookup: false,
    // Excluded by default (CCB-S5-032): a forwarded channel announcement is the
    // operator's content, not a member's, and whether his announcements belong on the
    // public archive is his decision to take deliberately - likely the day the website's
    // activity stream wants them, which is the consumer this category exists for.
    bridge: false,
    music: false,
  },
};

/** Operator-facing description of each category, shown beside its switch. */
export const CATEGORY_LABELS: Record<ReplyCategory, { label: string; help: string }> = {
  consent: {
    label: 'Consent confirmations and results',
    help: 'Her side of an opt-in or opt-out: the confirmation question, the result, an undo, and a refusal to act for somebody else.',
  },
  price: {
    label: 'Price answers',
    help: 'Market-data answers from the Crypto Prices plugin, including "I could not reach a provider".',
  },
  lookup: {
    label: 'Web search answers',
    help: 'Excluded by default: answers she built from web search results, plus the line she says when she could not look something up. The wording is the model own and the material came from outside the group.',
  },
  music: {
    label: 'Played tracks',
    help: 'Excluded by default: the caption she sent with a track, audiobook, documentary or spot from the library. The media itself is never published (no stripped derivative exists for the library tree); what would publish is the title line.',
  },
  bridge: {
    label: 'Channel announcements in the stream',
    // CCB-S5-043: this switch no longer decides whether announcements are PUBLIC. That is
    // per channel, on the Channel Bridge page, because an operator wants one channel public
    // and another private and a category cannot say that. What is left here is the question
    // the two surfaces make separate: do public announcements belong beside members' words.
    help:
      'Off by default, and this is not the publish switch: whether a channel is public at all ' +
      'is a switch per channel under Publishing, Announcements block. This decides whether announcements of ' +
      'public channels appear in the streams that show every group and have no channel ticked. A ' +
      'stream with a ticked channel shows the posts of the ticked channels and does not follow ' +
      'this switch, and neither does the announcement block.',
  },
  conversation: {
    label: 'Free conversation',
    help: 'Excluded by default: replies the local model wrote itself when a member talked to her without asking for anything, so the words are the model own rather than the application decision.',
  },
  search: {
    label: 'Search answers',
    help: 'Excluded by default: her answer repeats the words the member searched for, which publishes their text without their consent.',
  },
  status: {
    label: 'Status results',
    help: 'Excluded by default: the answer says how many of a member’s messages are NOT public, which is private even when their name is redacted.',
  },
  help: {
    label: 'Help text',
    help: 'The "here is what you can ask me" reply. Boilerplate she repeats often — excluded by default.',
  },
  notUnderstood: {
    label: 'Not-understood prompts',
    help: '"I did not quite catch that." Excluded by default: it records a failure, not a conversation.',
  },
  nickname: {
    label: 'Nickname retorts',
    help: 'Her answer to being called Aschenputtel. Excluded by default — a snub, not archive content.',
  },
  disambiguation: {
    label: 'Disambiguation questions',
    help: '"Which HEX did you mean?" Excluded by default: the answer that follows carries the meaning.',
  },
};

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function bool(v: unknown, d: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'on' || v === 'true') return true;
  if (v === 'off' || v === 'false') return false;
  return d;
}

/**
 * Normalizes untrusted admin input. Every category is written out explicitly —
 * a partial map would leave the SQL side falling back per key, and two places
 * deciding the same default is exactly how they drift apart.
 */
export function normalizeArchive(input: unknown): ArchiveSettings {
  const d = DEFAULT_ARCHIVE;
  const o = rec(input);
  const cats = rec(o['categories']);
  const categories = {} as Record<ReplyCategory, boolean>;
  for (const c of REPLY_CATEGORIES) categories[c] = bool(cats[c], d.categories[c]);
  const memberCats = rec(o['memberCategories']);
  const memberCategories = {} as Record<MemberCategory, boolean>;
  for (const c of MEMBER_CATEGORIES) {
    memberCategories[c] = bool(memberCats[c], d.memberCategories[c]);
  }

  const rawGuard = o['mentionGuard'];
  const guard = typeof rawGuard === 'string' ? rawGuard.trim() : '';
  return {
    publishBotMessages: bool(o['publishBotMessages'], d.publishBotMessages),
    stripMediaMetadata: true,
    memberCategories,
    mentionGuard: (MENTION_GUARDS as readonly string[]).includes(guard)
      ? (guard as MentionGuard)
      : d.mentionGuard,
    categories,
  };
}

/**
 * Would a reply of this category be published right now? The public archive does
 * NOT consult this — the SQL view is the gate. It exists so the capture side can
 * skip storing a reply nobody will ever publish, and so the admin can show what a
 * category currently does.
 */
export function categoryPublishes(s: ArchiveSettings, category: ReplyCategory | null): boolean {
  if (!s.publishBotMessages || !category) return false;
  return s.categories[category] === true;
}

const ARCHIVE_KEY = 'archive';

/** In-process cache of the archive settings, refreshed on write. */
export class ArchiveService {
  private constructor(
    private readonly db: Queryable,
    private current: ArchiveSettings,
  ) {}

  static async load(db: Queryable): Promise<ArchiveService> {
    const stored = await getSetting(db, ARCHIVE_KEY);
    return new ArchiveService(db, normalizeArchive(stored ?? {}));
  }

  /** All-defaults service, for harnesses and as a server fallback. */
  static withDefaults(db: Queryable): ArchiveService {
    return new ArchiveService(db, normalizeArchive({}));
  }

  get(): ArchiveSettings {
    return this.current;
  }

  /**
   * Accepts `unknown` on purpose: everything reaching it comes from an admin
   * form, and `normalizeArchive` is the thing that makes it a settings object.
   * Typing the parameter as `ArchiveSettings` would only have moved the cast to
   * the caller, where it would assert something nobody had checked yet.
   */
  async save(next: unknown, actor: string): Promise<void> {
    const normalized = normalizeArchive(next);
    await setSetting(this.db, ARCHIVE_KEY, normalized);
    await writeAudit(this.db, actor, 'archive.update', 'archive', normalized);
    this.current = normalized;
  }
}
