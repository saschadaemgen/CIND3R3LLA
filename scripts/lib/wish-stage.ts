/**
 * One member, in one state, says one thing, and this says what came of it (CCB-S6-078).
 *
 * The real engine, the real conversation about one post and the real commands over PGlite. The one part that
 * is given is the model that sorts: the real one (`verify-wishes-live.ts`) or what it answered when it was
 * asked (`verify-wishes.ts`). Her own words are never asked for: what she would say freely is "talk".
 */

import './made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { CapturedMessage } from '../../src/capture/message.js';
import { ApprovalChat } from '../../src/consent/approval-chat.js';
import { applyConsentChange } from '../../src/consent/apply.js';
import { chooseHide } from '../../src/consent/revocation.js';
import { newTermsText } from '../../src/consent/terms.js';
import { loadMigrationFiles } from '../../src/db/migrate.js';
import { grantPictureConsent } from '../../src/db/member-pictures.js';
import { setMemberCategory, upsertMessage } from '../../src/db/messages.js';
import { proposeOwnName } from '../../src/db/name-proposals.js';
import type { Queryable } from '../../src/db/pool.js';
import { setNeedsApproval } from '../../src/db/publication.js';
import { grantReactionConsent } from '../../src/db/reactions.js';
import { publishTerms } from '../../src/db/terms.js';
import { InteractionEngine, type InteractionDeps } from '../../src/interaction/engine.js';
import type { HerMessages } from '../../src/interaction/her-messages.js';
import { capabilityCatalog } from '../../src/interaction/intent.js';
import { NO_LEGAL_PAGES, type LegalPages } from '../../src/interaction/legal-pages.js';
import { DEFAULT_INTERACTION, normalizeInteraction, type InteractionSettings } from '../../src/interaction/settings.js';
import { seededPromptRules } from '../seeded-rules.js';
import type { WishTalk } from './wish-talks.js';
import type { Outcome, Standing } from './wishes.js';

export const PAGE = 'https://website.example/en/privacy';
const PAGES: LegalPages = { ...NO_LEGAL_PAGES, privacy: PAGE, privacyDe: 'https://website.example/de/datenschutz' };
export const ROOM = ['Ottilie', 'Fenwick', 'Marlies'];

export interface Said {
  outcome: Outcome | 'nothing';
  /** Everything she said, in order. */
  hers: string[];
  category: string | null;
}

export interface Member {
  id: string;
  group: number;
  name: string;
  /** Says it with her name, or in reply to her last message. */
  say(text: string, how?: { reply?: boolean; bare?: boolean; forwarded?: boolean; replyToOther?: string; replyToOwn?: number }): Promise<Said>;
  state(): Promise<{ live: boolean; paused: boolean; revoked: boolean; mode: string | null; waiting: number; names: { state: string; meaning: string }[]; public: number }>;
}

export interface WishStage {
  db: Queryable;
  engine: InteractionEngine;
  settings: () => InteractionSettings;
  member(standing: Standing, lang: string, o?: { name?: string; approval?: boolean }): Promise<Member>;
  close(): Promise<void>;
}

export async function openWishStage(o: {
  /** Whatever only the real model needs around a message. */
  outside?: () => unknown;
  change?: Partial<InteractionSettings>;
  freely?: (lang: string) => string | null;
} = {}): Promise<WishStage> {
  const pg = new PGlite({ extensions: { vector } });
  const db = {
    async query(text: string, values?: readonly unknown[]) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows || r.rows.length };
    },
  } as unknown as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await pg.query("INSERT INTO cinderella_bot_profiles (id, slug, display_name) OVERRIDING SYSTEM VALUE VALUES (1, 'wishes', 'Wishes')");
  const tx = async <T>(fn: (t: Queryable) => Promise<T>): Promise<T> => {
    await pg.exec('BEGIN');
    try {
      const r = await fn(db);
      await pg.exec('COMMIT');
      return r;
    } catch (error) {
      await pg.exec('ROLLBACK');
      throw error;
    }
  };
  await tx((t) => publishTerms(t, { after: 1, by: 'operator', textEn: newTermsText('en', true), textDe: newTermsText('de', true), namesClaude: true, privacyPage: PAGE, privacyPageDe: PAGES.privacyDe, announcements: [] } as never));

  let lang = 'en';
  const settings = (): InteractionSettings =>
    normalizeInteraction({ ...DEFAULT_INTERACTION, defaultLanguage: lang, legalPages: PAGES, timeZone: 'Europe/Berlin', replyLimitPerMember: 500, replyLimitPerChat: 500, ...o.change });
  const WAKE = settings().wakeWord;

  let item = 0;
  let hers: { text: string; itemId: number; category: string | null }[] = [];
  let did: Outcome[] = [];
  let moodNews = false;
  const out = (text: string, category: string | null): { itemId: number; sharedId: null } => {
    hers.push({ text, itemId: ++item, category });
    return { itemId: item, sharedId: null };
  };
  const rules = await seededPromptRules();
  const played = (): Promise<string> => (did.push('does:music'), Promise.resolve('sent'));
  const shelf = { tracks: [{ id: 1, title: 'Brass Kettle', artist: 'Nobody', genre: 'Chillstep' }], playlists: [{ name: 'Evenings', tracks: [{ id: 1, title: 'Brass Kettle' }] }], genres: ['Chillstep'] };
  const approvalRef: { now?: ApprovalChat } = {};
  const engine = new InteractionEngine({
    capabilities: () => capabilityCatalog(['PRICE', 'LOOKUP', 'MUSIC']), db, botProfileId: 1, settings, timeZone: 'Europe/Berlin', random: () => 0,
    send: (_m: CapturedMessage, text: string, meta: { category?: string | null }) => Promise.resolve(out(text, meta.category ?? null)),
    rules: () => rules, runTx: tx, mediaRoot: '/nowhere',
    personalize: (request: { mode?: string }) => {
      // Where several fit she chooses the song herself, from a list she is given.
      if (((request as { songs?: unknown[] }).songs?.length ?? 0) > 0) did.push('does:music');
      if (/asked you (?:for|to be yourself|to change your mood)/u.test(JSON.stringify(request))) moodNews = true;
      return Promise.resolve(request.mode === 'conversation' ? (o.freely?.(lang) ?? '(talks)') : null);
    },
    outside: o.outside ?? (() => ({ names: () => Promise.resolve(ROOM), told: () => Promise.resolve(0) })),
    room: () => Promise.resolve(ROOM.map((name, i) => ({ memberId: `room-${String(i)}`, name, role: 'member', since: '2026-01-01T00:00:00Z' }))),
    prices: () => ({ price: (symbol: string) => (did.push('does:price'), Promise.resolve({ kind: 'unknown-asset', symbol })), isPinned: () => Promise.resolve(false), standing: (word: string) => Promise.resolve(/^(?:btc|bitcoin)$/iu.test(word) ? 'given' : /^(?:usd|eur|euro|dollars?)$/iu.test(word) ? 'fiat' : 'unknown') }),
    priceSettings: () => ({ rateLimitPerMember: 1000, rateLimitPerChat: 1000, disclaimer: '' }),
    webSearch: () => ({ available: () => true, search: () => (did.push('does:web'), Promise.resolve({ kind: 'failed', failure: 'provider-error', detail: 'not in a check' })) }),
    music: () => ({
      facts: () => Promise.resolve({ tracks: 1, genres: [{ name: 'Chillstep', count: 1 }], playlists: 1 }), library: () => Promise.resolve(shelf),
      view: () => Promise.resolve({ playlists: [{ name: 'Evenings', trackCount: 1, mode: 'on-request' }] }), titleSong: () => Promise.resolve(null), tracksOf: () => Promise.resolve(null), tracksOfGenre: () => Promise.resolve(null),
      playSomething: played, playNext: played, playByTitle: played, playById: played, playByGenre: played, playByArtist: played, playFromPlaylist: played, playTitleSong: played, playUpload: () => Promise.resolve('off'), uploadLimitBytes: () => 0,
    }),
    takePostBack: (m: CapturedMessage) => (approvalRef.now as unknown as { takeOneBack?: (m: CapturedMessage) => Promise<boolean> })?.takeOneBack?.(m) ?? Promise.resolve(false),
    askAboutPost: (m: CapturedMessage) => (approvalRef.now as unknown as { askAbout?: (m: CapturedMessage) => Promise<boolean> })?.askAbout?.(m) ?? Promise.resolve(false),
  } as unknown as InteractionDeps);
  const approval = new ApprovalChat({
    db, botProfileId: 1, lang: () => lang, legalPages: () => PAGES, timeZone: () => 'Europe/Berlin',
    addressed: (m) => m.quotedFromBot || engine.isExplicitAddress(m), afterHerName: (m) => engine.afterHerName(m), hint: (m) => engine.hintToReply(m),
    sayInGroup: (m, text, asks) => {
      const ref = out(text, 'consent');
      engine.noteSent(m, ref, text, lang, asks === true ? { kind: 'approval' } : null);
      return Promise.resolve(ref);
    },
    transport: { sendDirect: () => Promise.reject(new Error('no direct chat here')), openDirect: () => Promise.reject(new Error('no direct chat here')) },
  });
  approvalRef.now = approval;
  const her = (engine as unknown as { her: HerMessages }).her;
  const count = async (sql: string, values: unknown[] = []): Promise<number> => Number((await db.query<{ n: string }>(sql, values)).rows[0]?.n ?? 0);

  // The others in the room have written, so their names are known here as names of members.
  for (const name of ROOM.slice(1)) {
    await upsertMessage(db, { groupId: 1, groupMsgId: ++item, sharedMsgId: null, senderMemberId: `room-${name}`, senderDisplayName: name, sentAt: new Date().toISOString(), type: 'text', textBody: 'good bread today', linksText: null, rawJson: {} } as never);
  }

  let group = 100;
  return {
    db, engine, settings,
    async member(standing, inLang, how = {}) {
      lang = inLang === 'de' ? 'de' : 'en';
      const mine = lang;
      group += 1;
      const g = group;
      const id = `member-${String(g)}`;
      const name = how.name ?? 'Ottilie';
      const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();
      if (standing !== 'new' && standing !== 'named') {
        await applyConsentChange(db, { memberId: id, at: ago(standing === 'live' ? 3 : 600), action: 'opt_in', source: 'slash', approvedBy: 'operator', termsVersion: standing === 'paused' ? 1 : 2 });
        await grantPictureConsent(db, id, ago(2));
        await grantReactionConsent(db, id, ago(2));
      }
      if (standing === 'hidden') {
        await applyConsentChange(db, { memberId: id, at: ago(300), action: 'opt_out', source: 'slash' });
      }
      await setNeedsApproval(db, g, how.approval === true);
      const own: number[] = [];
      for (const text of ['the lamp in the yard is blue', 'I baked plum cake on sunday']) {
        own.push(++item);
        await upsertMessage(db, { groupId: g, groupMsgId: item, sharedMsgId: null, senderMemberId: id, senderDisplayName: name, sentAt: ago(standing === 'hidden' ? 400 : 1), type: 'text', textBody: text, linksText: null, rawJson: {} } as never);
      }
      if (standing === 'hidden') await chooseHide(db, { memberId: id, at: ago(290), source: 'natural' });
      if (standing === 'named') await proposeOwnName(db, { botProfileId: 1, groupId: g, groupName: 'demo', memberId: id, displayName: name }, 'the musician');

      const state: Member['state'] = async () => {
        const row = (await db.query<{ revoked_at: string | null; revocation_mode: string | null; paused: boolean }>('SELECT c.revoked_at, c.revocation_mode, n.paused_from IS NOT NULL AS paused FROM consent c JOIN consent_now n USING (member_id) WHERE c.member_id = $1', [id])).rows[0];
        return {
          live: row !== undefined && row.revoked_at === null, paused: row?.paused ?? false, revoked: row !== undefined && row.revoked_at !== null, mode: row?.revocation_mode ?? null,
          waiting: await count("SELECT count(*) AS n FROM publication_requests WHERE member_id = $1 AND state = 'pending'", [id]),
          names: (await db.query<{ state: string; meaning: string }>('SELECT state, meaning FROM cinderella_public_name_proposals WHERE member_id = $1 ORDER BY id', [id])).rows,
          public: await count('SELECT count(*) AS n FROM published_messages WHERE sender_member_id = $1', [id]),
        };
      };
      let last: { text: string; itemId: number } | undefined;
      return {
        id, group: g, name, state,
        async say(text, as = {}) {
          lang = mine;
          hers = [];
          did = [];
          moodNews = false;
          const before = await state();
          const moods = await count('SELECT count(*) AS n FROM cinderella_mood_now');
          const said = as.reply === true || as.bare === true || text.startsWith('/') ? text : `${WAKE}, ${text}`;
          const quoted = as.reply === true ? last : undefined;
          const msg = {
            groupId: g, groupName: 'demo', itemId: ++item, sharedMsgId: undefined, senderMemberId: id, senderDisplayName: name, senderRole: 'owner', senderGroupMemberId: g, senderContactId: undefined,
            sentAt: new Date().toISOString(), type: 'text', text: said, linkPreview: undefined, file: undefined, forwarded: as.forwarded === true, quotedFromBot: quoted !== undefined,
            ...(quoted === undefined ? {} : { quotedText: quoted.text, quoted: { itemId: quoted.itemId } }),
            ...(as.replyToOther === undefined ? {} : { quotedText: as.replyToOther, quoted: { itemId: 1, memberId: 'somebody-else' } }),
            ...(as.replyToOwn === undefined ? {} : { quotedText: 'the lamp in the yard is blue', quoted: { itemId: own[as.replyToOwn], memberId: id } }),
            raw: {},
          } as unknown as CapturedMessage;
          await upsertMessage(db, { groupId: g, groupMsgId: msg.itemId, sharedMsgId: null, senderMemberId: id, senderDisplayName: name, sentAt: msg.sentAt, type: 'text', textBody: said, linksText: null, rawJson: {}, memberCategory: (engine as { mayBeAWish?: (m: CapturedMessage) => boolean }).mayBeAWish?.(msg) === true ? 'pending' : null } as never);
          const byPost = await approval.handleGroup(msg);
          const handled = byPost || (await engine.handle(msg));
          const category = byPost ? 'consent' : engine.lastHandledCategory();
          await setMemberCategory(db, g, msg.itemId, handled ? category : null);
          last = hers.at(-1) ?? last;
          const after = await state();
          const asked = hers.length === 0 ? undefined : her.repliedTo({ groupId: g, quoted: { itemId: last?.itemId as number } })?.question?.asked;
          const text0 = hers[0]?.text ?? '';
          const { aboutHer } = engine as unknown as { aboutHer: ReadonlySet<string> | ReadonlyMap<string, unknown> };
          const outcome = ((): Said['outcome'] => {
            // An undo of a moment ago takes the publishing back as well, and says so in its own words.
            if (/^↩️|^🌙 (?:Taking your words back is the one|Das Zurücknehmen ist)/u.test(text0)) return 'does:undo';
            if (before.live && !after.live) return 'does:unpublish';
            if (before.names.some((n) => n.state === 'waiting') && !after.names.some((n) => n.state === 'waiting')) return 'does:name-back';
            if (asked !== undefined) {
              const kind = asked.kind as string;
              if (kind === 'deleteConfirm' || kind === 'revokeChoice') return 'ask:delete';
              if (kind === 'restoreConfirm') return 'ask:restore';
              if (kind === 'terms') return 'ask:terms';
              if (kind === 'consent') return (asked as { intent: string }).intent === 'PUBLISH' ? 'ask:publish' : 'ask:unpublish';
              if (kind === 'approval') return 'ask:post';
              if (kind === 'ownName') return 'ask:name';
              if (kind === 'ownNameMeaning') return 'ask:meaning';
              if (kind === 'ownNameBack') return 'ask:name-back';
              if (kind === 'music') return did[0] ?? 'ask:music';
            }
            if (did[0] !== undefined) return did[0];
            if (/^🔒|^🕯️ (?:Do you mean yourself|Meinst du dich)|^(?:Only your own name|Nur deinen eigenen)|^(?:I can only publish your own|Ich kann nur deine eigenen)|^(?:That list is filled by|Diese Liste füllt nur)/u.test(text0)) return 'refused';
            if (/^📜/u.test(text0)) return 'does:status';
            if (/^🔍/u.test(text0)) return 'does:search';
            if (/^🎵/u.test(text0)) return 'does:music';
            if (/⚡|🔑 \*|^🕯️ (?:Here is what I can do|Das kann ich in)/u.test(text0)) return 'does:help';
            // She tells what she can do in her own words, with her abilities before her.
            if (aboutHer.has(`${String(g)}:${String(msg.itemId)}`) && /(?:can|could|options|kann|k(?:ö|oe)nn)/iu.test(text)) return 'does:help';
            if (moodNews) return 'does:mood';
            return hers.length === 0 ? 'nothing' : 'talk';
          })();
          if ((outcome === 'talk' || outcome === 'nothing') && (await count('SELECT count(*) AS n FROM cinderella_mood_now')) !== moods) return { outcome: 'does:mood', hers: hers.map((h) => h.text), category };
          return { outcome, hers: hers.map((h) => h.text), category };
        },
      };
    },
    close: () => pg.close(),
  };
}

/** One conversation from beginning to end. True when every step and the end came out as they have to. */
export async function runTalk(stage: WishStage, talk: WishTalk, say: (line: string) => void, heard: () => string = () => ''): Promise<boolean> {
  say(`\n-- ${talk.id} (${talk.standing}, ${talk.lang})`);
  const m = await stage.member(talk.standing, talk.lang);
  let good = true;
  for (const step of talk.steps) {
    const came = await m.say(step.text, step.how === 'r' ? { reply: true } : step.how === 'forwarded' ? { forwarded: true } : step.how === 'bare' ? { bare: true } : {});
    const text = came.hers.join('\n');
    const ok = (step.right as readonly string[]).includes(came.outcome) && (step.says === undefined || step.says.test(text)) && !(step.not?.test(text) ?? false);
    good &&= ok;
    const model = heard();
    say(`${ok ? '  ok ' : ' --- '} > ${step.text}  ->  ${came.outcome}${model === '' ? '' : `  {${model}}`}\n       | ${text.replace(/\n/gu, ' / ').slice(0, 420)}`);
  }
  const now = await m.state();
  const waiting = now.names.find((x) => x.state === 'waiting')?.meaning ?? null;
  const end =
    (talk.then.live === undefined || talk.then.live === now.live) && (talk.then.paused === undefined || talk.then.paused === now.paused) && (talk.then.revoked === undefined || talk.then.revoked === now.revoked) &&
    (talk.then.waiting === undefined || (talk.then.waiting === 'any' ? waiting !== null : talk.then.waiting === waiting));
  if (!end) say(` ---  at the end: ${JSON.stringify(now)}`);
  return good && end;
}
