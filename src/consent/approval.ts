/**
 * Asking, deciding and telling (CCB-S6-023, D-284).
 *
 * A member's own message is the only thing that creates a request. The operator's part is
 * `decide`, which works on a request that exists and is waiting.
 */

import { isSomebodysWords } from '../interaction/wishes.js';
import { applyConsentChange } from './apply.js';
import { currentTerms } from '../db/terms.js';
import { approvalLine } from './approval-copy.js';
import type { Queryable } from '../db/pool.js';
import type { RequestStep } from '../db/publication.js';
import {
  addExtrasToPending,
  createRequest,
  dropAsking,
  getRequest,
  isPublishing,
  listRequests,
  markDecided,
  needsApproval,
  renewStanding,
  submitRequest,
  updateAsking,
  withdrawSingle,
  type PublicationRequest,
  type RequestChannel,
} from '../db/publication.js';
import { grantPictureConsent, hasPictureConsent, noteMemberPicture, releaseMemberPicture } from '../db/member-pictures.js';
import { grantReactionConsent, hasReactionConsent } from '../db/reactions.js';
import { log } from '../log.js';
import { isPlainMatter, placeNamed } from '../interaction/her-messages.js';

export const MAX_PENDING_SINGLES = 5;
const RECENT_POSTS = 5;

export type TxRunner = <T>(fn: (db: Queryable) => Promise<T>) => Promise<T>;

/* ── A standing request ───────────────────────────────────────────────────── */

export interface StandingAsk {
  memberId: string;
  groupId: number;
  groupMemberId?: number | undefined;
  contactId?: number | undefined;
  botProfileId?: number | undefined;
  displayName: string;
  /** The asking message's own time: posts from here on are held for the decision. */
  at: string;
  source: 'slash' | 'natural';
  lang: string;
  /** The version of the terms their yes was for (CCB-S6-071). */
  termsVersion: number;
  /** Picture and reactions, which only a question naming them can ask for. */
  extras?: boolean | undefined;
  picture?: string | undefined;
}

export type StandingOutcome = 'active' | 'pending' | 'already-pending' | 'already-active' | 'extras-added';

export async function requestStanding(db: Queryable, ask: StandingAsk): Promise<StandingOutcome> {
  // A second request from somebody publishing moves nothing (their start date stays).
  if (await isPublishing(db, ask.memberId)) {
    // Approved for their words between the question and the yes: the yes named the rest too.
    const lacks =
      ask.extras === true &&
      !((await hasPictureConsent(db, ask.memberId)) && (await hasReactionConsent(db, ask.memberId)));
    if (!lacks) return 'already-active';
    await grantExtras(db, ask.memberId, ask.at, ask.picture);
    return 'extras-added';
  }

  if (!(await needsApproval(db, ask.groupId))) {
    await applyConsentChange(db, {
      memberId: ask.memberId,
      at: ask.at,
      action: 'opt_in',
      source: ask.source,
      termsVersion: ask.termsVersion,
      approvedBy: 'approval-off',
    });
    if (ask.extras === true) await grantExtras(db, ask.memberId, ask.at, ask.picture);
    return 'active';
  }

  const waiting = await listRequests(db, {
    memberId: ask.memberId,
    state: 'pending',
    kind: 'standing',
  });
  if (waiting.some((r) => r.termsVersion < ask.termsVersion)) {
    // Asked under older terms, which nobody can approve any more. This yes takes its place.
    await renewStanding(db, {
      memberId: ask.memberId,
      requestedAt: ask.at,
      termsVersion: ask.termsVersion,
      withPicture: ask.extras === true,
      withReactions: ask.extras === true,
      picture: ask.extras === true ? ask.picture : undefined,
    });
    return 'pending';
  }
  if (waiting.length > 0) {
    if (ask.extras === true) await addExtrasToPending(db, ask.memberId, ask.picture);
    return 'already-pending';
  }
  await createRequest(db, {
    kind: 'standing',
    state: 'pending',
    memberId: ask.memberId,
    groupId: ask.groupId,
    groupMemberId: ask.groupMemberId,
    contactId: ask.contactId,
    botProfileId: ask.botProfileId,
    displayName: ask.displayName,
    withPicture: ask.extras === true,
    withReactions: ask.extras === true,
    picture: ask.extras === true ? ask.picture : undefined,
    source: ask.source,
    lang: ask.lang,
    requestedAt: ask.at,
    termsVersion: ask.termsVersion,
  });
  return 'pending';
}

async function grantExtras(
  db: Queryable,
  memberId: string,
  at: string,
  picture: string | undefined,
): Promise<void> {
  await grantReactionConsent(db, memberId, at);
  await grantPictureConsent(db, memberId, at);
  await noteMemberPicture(db, memberId, picture);
}

/* ── The operator's decision ──────────────────────────────────────────────── */

/** `old-terms`: asked before the terms changed. Approving it would publish something on terms that are over. */
export type Decision = 'approved' | 'refused' | 'not-waiting' | 'post-gone' | 'old-terms';

export async function decide(
  runTx: TxRunner,
  id: number,
  approve: boolean,
  actor: string,
  reason: string | null,
): Promise<Decision> {
  return runTx(async (db) => {
    const request = await getRequest(db, id);
    if (request === null || request.state !== 'pending') return 'not-waiting';
    if (!approve) {
      return (await markDecided(db, id, 'refused', actor, reason)) ? 'refused' : 'not-waiting';
    }
    if (request.termsVersion < (await currentTerms(db)).version) return 'old-terms';
    if (request.kind === 'single' && !(await postStillHeld(db, request.messageId))) {
      return 'post-gone';
    }
    if (!(await markDecided(db, id, 'approved', actor, null))) return 'not-waiting';
    if (request.kind === 'standing') {
      await applyConsentChange(db, {
        memberId: request.memberId,
        at: request.requestedAt,
        action: 'opt_in',
        source: request.source,
        termsVersion: request.termsVersion,
        approvedBy: actor,
      });
      // The first asking time is the one that counts for reactions too.
      if (request.withPicture) {
        await grantPictureConsent(db, request.memberId, request.requestedAt);
        await noteMemberPicture(db, request.memberId, request.picture ?? undefined);
      }
      if (request.withReactions) {
        await grantReactionConsent(db, request.memberId, request.requestedAt);
      }
    } else if (request.withPicture && request.picture !== null) {
      await releaseMemberPicture(db, request.memberId, request.picture);
    }
    return 'approved';
  });
}

async function postStillHeld(db: Queryable, messageId: number | null): Promise<boolean> {
  if (messageId === null) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM messages
      WHERE id = $1 AND content_swept_at IS NULL AND NOT deleted AND NOT group_deleted`,
    [messageId],
  );
  return rows.length > 0;
}

/* ── A single post ────────────────────────────────────────────────────────── */

/** Whether a message asks for ONE post to be published, not for publishing from now on. */
export function asksForSinglePost(text: string, repliesToSomething: boolean): boolean {
  const t = text.toLowerCase();
  // "How does publishing work?" asks something, and what stands in quotation marks is somebody's (CCB-S6-078).
  if (/^\P{L}*(?:\p{L}+,\s*)?(?:how|what|why|who|when|where|which|wie|was|warum|wieso|wer|wann|wo|welche\p{L}*)(?!\p{L})/u.test(t) || isSomebodysWords(text)) return false;
  if (!/\bpublish\b|veröffentlich|veroeffentlich/.test(t)) return false;
  if (/unpublish|\/publish|\b(not|don't|do not|never|nicht|nie)\b/.test(t)) return false;
  if (/\b(everything|all my|from now|always|future|alles|alle meine|ab jetzt|immer)\b/.test(t)) {
    return false;
  }
  const oneThing =
    /\b(this|that|the last|my last)\s+(one|post|message|photo|picture|video|voice|file|link)\b|\b(only|just)\s+(this|that)\b|\bpublish\s+(this|that)\b|\b(diesen|dieses|diese|den|das|meinen letzten|mein letztes)\s+(beitrag|post|nachricht|foto|bild|video|datei|link)\b|\b(nur\s+)?(das|diesen|dies)\s+(hier\s+)?veröffentlich|veröffentlich\w*\s+(bitte\s+)?(nur\s+)?(das|diesen|dies)\b/.test(
      t,
    );
  // "Publish me" replying to a post is still about that post only when it says so.
  if (oneThing) return true;
  return repliesToSomething && !/\bpublish me\b|veröffentliche mich/.test(t);
}

export interface PostRef {
  /** The quoted item's id in the group, when the core knows it. */
  itemId?: number | undefined;
  sharedId?: string | undefined;
  /** The stable member id of whoever wrote the quoted item; absent for her own. */
  memberId?: string | undefined;
}

export type PostLookup =
  | { status: 'ok'; messageId: number; quote: string }
  | { status: 'not-yours' | 'gone' | 'cannot' | 'already' };

interface PostRow {
  id: string | number;
  sender_member_id: string;
  is_bot: boolean;
  text_body: string | null;
  type: string;
  content_swept_at: unknown;
  deleted: boolean;
  group_deleted: boolean;
  moderation_state: string;
  member_category: string | null;
  published: boolean;
  requested: boolean;
}

const POST_COLUMNS = `m.id, m.sender_member_id, m.is_bot, m.text_body, m.type::text AS type,
  m.content_swept_at, m.deleted, m.group_deleted, m.moderation_state::text AS moderation_state,
  m.member_category, s.published,
  EXISTS (SELECT 1 FROM publication_requests q
           WHERE q.message_id = m.id AND q.kind = 'single'
             AND (q.state = 'approved'
                  OR q.state = 'pending' AND q.terms_version = (SELECT max(version) FROM consent_terms))) AS requested`;

export function quoteOf(text: string | null, type: string): string {
  const body = (text ?? '').replace(/\s+/g, ' ').trim();
  const short = body.length > 60 ? `${body.slice(0, 57)}...` : body;
  if (type === 'text' || type === 'link') return short;
  return short === '' ? `[${type}]` : `[${type}] ${short}`;
}

function judge(row: PostRow | undefined, memberId: string): PostLookup {
  if (row === undefined) return { status: 'gone' };
  if (row.is_bot || row.sender_member_id !== memberId) return { status: 'not-yours' };
  if (row.content_swept_at !== null || row.deleted || row.group_deleted) return { status: 'gone' };
  if (
    row.moderation_state === 'rejected' ||
    ['consent', 'confirmation', 'pending'].includes(row.member_category ?? '')
  ) {
    return { status: 'cannot' };
  }
  if (row.published || row.requested) return { status: 'already' };
  return { status: 'ok', messageId: Number(row.id), quote: quoteOf(row.text_body, row.type) };
}

/** The post a member replied to, checked to be theirs and still held. */
export async function lookupPost(
  db: Queryable,
  groupId: number,
  memberId: string,
  ref: PostRef,
): Promise<PostLookup> {
  if (ref.memberId !== undefined && ref.memberId !== memberId) return { status: 'not-yours' };
  const { rows } = await db.query<PostRow>(
    `SELECT ${POST_COLUMNS}
       FROM messages m JOIN message_publish_state s ON s.id = m.id
      WHERE m.group_id = $1
        AND (m.group_msg_id = $2 OR ($3::text IS NOT NULL AND m.shared_msg_id = $3))
      LIMIT 1`,
    [groupId, ref.itemId ?? null, ref.sharedId ?? null],
  );
  return judge(rows[0], memberId);
}

async function postById(db: Queryable, id: number, memberId: string): Promise<PostLookup> {
  const { rows } = await db.query<PostRow>(
    `SELECT ${POST_COLUMNS}
       FROM messages m JOIN message_publish_state s ON s.id = m.id WHERE m.id = $1`,
    [id],
  );
  return judge(rows[0], memberId);
}

/** The member's latest posts that could still be released, newest first. */
export async function recentPosts(
  db: Queryable,
  groupId: number,
  memberId: string,
): Promise<{ messageId: number; quote: string }[]> {
  const { rows } = await db.query<PostRow>(
    `SELECT ${POST_COLUMNS}
       FROM messages m JOIN message_publish_state s ON s.id = m.id
      WHERE m.group_id = $1 AND m.sender_member_id = $2 AND NOT m.is_bot
        AND m.content_swept_at IS NULL AND NOT m.deleted AND NOT m.group_deleted
        AND m.moderation_state <> 'rejected' AND NOT s.published
        -- A serious message is offered to nobody. Asked for outright, by a reply to it, it can be released.
        AND coalesce(m.member_category, '') NOT IN ('consent','confirmation','pending','private')
      ORDER BY m.sent_at DESC, m.id DESC
      LIMIT ${RECENT_POSTS * 2}`,
    [groupId, memberId],
  );
  return rows
    .filter((r) => !r.requested)
    .slice(0, RECENT_POSTS)
    .map((r) => ({ messageId: Number(r.id), quote: quoteOf(r.text_body, r.type) }));
}

export interface SingleAsk {
  memberId: string;
  groupId: number;
  groupMemberId?: number | undefined;
  contactId?: number | undefined;
  botProfileId?: number | undefined;
  displayName: string;
  at: string;
  lang: string;
  /** The post the member replied to, if any. */
  ref?: PostRef | undefined;
  picture?: string | undefined;
}

/** Where the conversation goes on, and what she says there. */
export interface Turn {
  channel: RequestChannel;
  text: string;
}

const listText = (posts: { quote: string }[]): string =>
  posts.map((p, i) => `${i + 1}. ${p.quote}`).join('\n');

/**
 * Opens the conversation about one post. Nothing is requested yet: the request is `asking`
 * until the member's last yes, and the operator does not see it.
 */
export async function beginSingle(
  db: Queryable,
  ask: SingleAsk,
): Promise<{ request?: PublicationRequest; text: string }> {
  const waiting = await listRequests(db, {
    memberId: ask.memberId,
    state: 'pending',
    kind: 'single',
  });
  if (waiting.length >= MAX_PENDING_SINGLES) {
    return { text: approvalLine('tooMany', ask.lang, { n: String(waiting.length) }) };
  }
  await dropAsking(db, ask.memberId);
  const found = ask.ref ? await lookupPost(db, ask.groupId, ask.memberId, ask.ref) : undefined;
  if (found !== undefined && found.status !== 'ok') {
    return { text: approvalLine(found.status === 'not-yours' ? 'notYours' : found.status, ask.lang) };
  }
  const posts = found ? [] : await recentPosts(db, ask.groupId, ask.memberId);
  if (found === undefined && posts.length === 0) return { text: approvalLine('noPosts', ask.lang) };
  const request = await createRequest(db, {
    kind: 'single',
    state: 'asking',
    memberId: ask.memberId,
    groupId: ask.groupId,
    groupMemberId: ask.groupMemberId,
    contactId: ask.contactId,
    botProfileId: ask.botProfileId,
    displayName: ask.displayName,
    messageId: found?.messageId,
    step: found ? 'confirm' : 'which',
    withPicture: true,
    picture: ask.picture,
    source: 'natural',
    lang: ask.lang,
    requestedAt: ask.at,
    termsVersion: (await currentTerms(db)).version,
  });
  return {
    request,
    text: found
      ? approvalLine('confirmPost', ask.lang, { quote: found.quote })
      : approvalLine('whichPost', ask.lang, { list: listText(posts) }),
  };
}

const NO = /^\s*(no|nope|cancel|stop|nein|nee|abbrechen|lass es)\b/i;
const YES = /^\s*(yes|yeah|yep|sure|ok|okay|ja|jo|klar|gern|gerne)\b/i;
const WITHOUT_NAME = /without (my )?name|no name|anonym|ohne (meinen )?namen/i;
/** A yes with a doubt in it is none (CCB-S6-050). */
const saysYes = (text: string): boolean => YES.test(text) && isPlainMatter(text);

/** Could these words be an answer to the question that is open, wherever they were written? */
export function soundsLikeAnAnswer(step: RequestStep | null, text: string): boolean {
  if (NO.test(text)) return true;
  if (step === 'which') return placeNamed(text, 9) !== null;
  return saysYes(text) || (step === 'agree' && WITHOUT_NAME.test(text));
}

/**
 * One answer in an open conversation. Undefined means the message is not an answer to it,
 * and is handled like any other message.
 */
export async function answerSingle(
  db: Queryable,
  request: PublicationRequest,
  text: string,
  at: string,
): Promise<string | undefined> {
  const lang = request.lang;
  if (NO.test(text) && request.step !== 'confirm') {
    await dropAsking(db, request.memberId);
    return approvalLine('dropped', lang);
  }

  if (request.step === 'which') {
    let found: PostLookup | undefined;
    const recent = await recentPosts(db, request.groupId, request.memberId);
    const number = placeNamed(text, recent.length);
    if (number !== null) {
      const picked = recent[number - 1];
      if (picked) found = await postById(db, picked.messageId, request.memberId);
    }
    if (found === undefined) return undefined;
    if (found.status !== 'ok') {
      return approvalLine(found.status === 'not-yours' ? 'notYours' : found.status, lang);
    }
    await updateAsking(db, request.id, { step: 'confirm', messageId: found.messageId });
    return approvalLine('confirmPost', lang, { quote: found.quote });
  }

  if (request.step === 'confirm') {
    if (NO.test(text)) {
      const posts = await recentPosts(db, request.groupId, request.memberId);
      await updateAsking(db, request.id, { step: 'which', messageId: null });
      return approvalLine('whichPost', lang, { list: listText(posts) });
    }
    if (!saysYes(text)) return undefined;
    // What they are asked to agree to is what holds at this moment.
    await updateAsking(db, request.id, { step: 'agree', termsVersion: (await currentTerms(db)).version });
    return approvalLine('agree', lang);
  }

  const anonymous = WITHOUT_NAME.test(text);
  if (!anonymous && !saysYes(text)) return undefined;
  const post = await postById(db, request.messageId ?? 0, request.memberId);
  if (post.status !== 'ok') {
    await dropAsking(db, request.memberId);
    return approvalLine(post.status === 'not-yours' ? 'notYours' : post.status, lang);
  }
  const terms = await currentTerms(db);
  if (request.termsVersion < terms.version) {
    // The terms changed between the question and the yes: the same question, for the new ones.
    await updateAsking(db, request.id, { termsVersion: terms.version });
    return approvalLine('agree', lang);
  }
  if (anonymous) await updateAsking(db, request.id, { withName: false, withPicture: false });
  if (!(await submitRequest(db, request.id, at))) return approvalLine('failed', lang);
  if (!(await needsApproval(db, request.groupId))) {
    await decide((fn) => fn(db), request.id, true, 'approval-off', null);
    log.info(`Publication: one post released in a group that needs no approval.`);
    return approvalLine('singlePublishedDirectly', lang);
  }
  return approvalLine('singleWaiting', lang);
}

/** A member takes one post back by replying to it. */
export async function takeBackPost(
  db: Queryable,
  groupId: number,
  memberId: string,
  ref: PostRef,
): Promise<boolean> {
  const { rows } = await db.query<{ id: string | number }>(
    `SELECT id FROM messages
      WHERE group_id = $1 AND sender_member_id = $2
        AND (group_msg_id = $3 OR ($4::text IS NOT NULL AND shared_msg_id = $4))
      LIMIT 1`,
    [groupId, memberId, ref.itemId ?? null, ref.sharedId ?? null],
  );
  return rows[0] ? withdrawSingle(db, memberId, Number(rows[0].id)) : false;
}
