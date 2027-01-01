/**
 * The seeded panel for local previews and for the checks that drive the whole panel: the REAL
 * server with the REAL views against an in-process PGlite database seeded with placeholder
 * data. No live PostgreSQL, no SimpleX core, no secrets.
 *
 * DEV ONLY. Fixed placeholder credentials and seeded fake data.
 */

import { join, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import argon2 from 'argon2';
import { buildServer, registerNav } from '../../src/web/server.js';
import { registerAdminViews } from '../../src/web/views/index.js';
import { SessionStore } from '../../src/web/session.js';
import { loadMigrationFiles } from '../../src/db/migrate.js';
import {
  recordMediaError,
  setDeletedById,
  setModerationState,
  updateMedia,
  upsertMessage,
} from '../../src/db/messages.js';
import { createReport } from '../../src/db/reports.js';
import { placeHold } from '../../src/db/holds.js';
import { recordOptIn } from '../../src/db/consent.js';
import { createRequest } from '../../src/db/publication.js';
import {
  createBotOnboardingProfile,
  updateBotPersonality,
} from '../../src/profiles/bot-onboarding.js';
import { DEFAULT_ORIGIN, DEFAULT_PERSONALITY } from '../../src/interaction/personality.js';
import { listMoods, setMood } from '../../src/db/moods.js';
import { recordBlockedName } from '../../src/interaction/blocked-name-log.js';
import { SettingsService } from '../../src/settings/service.js';
import { WebSearchService, setWebSearchService } from '../../src/plugins/web-search/service.js';
import { PromptRuleService, setPromptRuleService } from '../../src/interaction/prompt-rule-service.js';
import { setOverrideRecorded } from '../../src/db/prompt-rule-overrides.js';
import { WEB_SEARCH_DEFAULTS } from '../../src/plugins/web-search/settings.js';
import { PluginService } from '../../src/plugins/service.js';
import { WEB_SEARCH_ID } from '../../src/plugins/web-search/plugin.js';
import { MUSIC_ID } from '../../src/plugins/music/plugin.js';
import {
  assignPlaylist,
  createPlaylist,
  insertTrack,
  setPlaylistTracks,
} from '../../src/plugins/music/store.js';
import { KNOWLEDGE_BASE_ID } from '../../src/plugins/knowledge-base/plugin.js';
import { CHANNEL_BRIDGE_ID } from '../../src/plugins/channel-bridge/plugin.js';
import {
  insertBridgeMapping,
  insertBridgePost,
  recordBridgeForward,
  resolveBridgePost,
  upsertBridgeChannel,
  setPostMedia,
} from '../../src/plugins/channel-bridge/store.js';
import { buildOrigin, channelKeyFor } from '../../src/plugins/channel-bridge/origin.js';
import { ensureChannelPublication, setChannelPublication } from '../../src/plugins/channel-bridge/publication.js';
import { archiveCarriedPosts } from '../../src/plugins/channel-bridge/stream-posts.js';
import { insertBotMessage } from '../../src/db/bot-messages.js';
import { noteSource } from '../../src/db/source-pictures.js';
import { drawOwnSvg } from '../../src/media/picture.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../../src/db/embeds.js';
import { proposeOwnName } from '../../src/db/name-proposals.js';
import { addPublicName } from '../../src/db/public-names.js';
import { refreshCaptureRooms } from '../../src/capture/room-service.js';
import type { T } from '@simplex-chat/types';
import {
  KnowledgeService,
  checksumOf,
  setKnowledgeService,
  singleConnectionTransaction,
} from '../../src/knowledge/service.js';
import { Embedder, EMBEDDING_DIMENSIONS } from '../../src/knowledge/embed.js';
import { AiRuntimeService } from '../../src/interaction/ai-runtime.js';
import { ClaudeThinker, setClaude } from '../../src/interaction/claude/service.js';

/** Nobody is asked. */
const madeUpClaude = (): Promise<Response> =>
  Promise.resolve(
    new Response(JSON.stringify({ content: [{ type: 'text', text: 'The connection works.' }], stop_reason: 'end_turn', usage: { input_tokens: 20, output_tokens: 40 } }), { status: 200 }),
  );

import { setGrant, upsertDocument } from '../../src/db/knowledge.js';
import { SecurityService } from '../../src/security/settings.js';
import { startQueue } from '../../src/queue/index.js';
import type { Queryable } from '../../src/db/pool.js';
import type { AdminConfig, Config } from '../../src/config.js';
import type { FastifyInstance } from 'fastify';

process.env['CINDERELLA_PREVIEW'] = '1';

const PASSWORD = 'preview-password';

/** What a check needs to know about the seeded panel. */
export interface PreviewApp {
  app: FastifyInstance;
  db: Queryable;
  /** The two seeded bots: the primary and the support desk. */
  botIds: [number, number];
  password: string;
}

/**
 * The seeded panel, built and not yet listening. `scripts/admin-preview.ts` listens on it;
 * the checks drive it in process.
 */
export async function buildPreviewApp(PORT: number, quiet = false): Promise<PreviewApp> {
  const say = (line: string): void => {
    if (!quiet) console.log(line);
  };

  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return {
        rows: res.rows as never[],
        rowCount: (res.affectedRows ?? res.rows.length) as number,
      };
    },
  };
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);

  // --- Seed placeholder data (never real member data) ---
  const A = 'member-alice-0000000000000000';
  const B = 'member-bob-00000000000000000';
  await recordOptIn(db, A, '2026-07-10T08:00:00Z', 'before-approval');

  const seed = (id: number, member: string, type: string, text: string | null, sentAt: string) =>
    upsertMessage(db, {
      groupId: 1,
      groupMsgId: id,
      sharedMsgId: null,
      senderMemberId: member,
      senderDisplayName: member === A ? 'Alice' : 'Bob',
      sentAt,
      type: type as never,
      textBody: text,
      linksText: null,
      rawJson: { seed: id },
    });

  await seed(
    1,
    A,
    'text',
    'The pumpkin carriage departs at midnight sharp.',
    '2026-07-14T09:00:00Z',
  );
  await seed(
    2,
    A,
    'link',
    'Coverage of the royal ball: https://gazette.example/royal-ball',
    '2026-07-14T10:00:00Z',
  );
  await seed(
    3,
    B,
    'text',
    'Bob has not opted in, so this stays unpublished.',
    '2026-07-14T11:00:00Z',
  );
  await seed(4, A, 'image', null, '2026-07-15T12:00:00Z');
  await updateMedia(db, 1, 4, {
    mediaPath: '2026/07/4-placeholder.jpg',
    mediaMime: 'image/jpeg',
    mediaSize: 20480,
  });
  await seed(5, A, 'file', null, '2026-07-13T08:00:00Z');
  await recordMediaError(db, 1, 5, 'XFTP relay AUTH error (seeded example)');
  // Alice consented on 2026-07-10; this predates it, so it stays unpublished
  // (forward-only) — exercises the "sent before opt-in" reason.
  await seed(
    6,
    A,
    'text',
    'Posted before Alice opted in, so it stays unpublished.',
    '2026-07-08T09:00:00Z',
  );

  // Two requests waiting on the Approvals page (CCB-S6-023): one standing, one single post.
  await createRequest(db, {
    kind: 'standing', state: 'pending', memberId: B, groupId: 1, displayName: 'Bob',
    withPicture: true, withReactions: true, source: 'natural', lang: 'en', termsVersion: 1,
    requestedAt: '2026-07-14T10:30:00Z',
  });
  const single = await db.query<{ id: string }>('SELECT id FROM messages WHERE group_msg_id = 6');
  await createRequest(db, {
    kind: 'single', state: 'pending', memberId: A, groupId: 1, displayName: 'Alice',
    messageId: Number(single.rows[0]?.id), source: 'natural', lang: 'en', termsVersion: 1,
    requestedAt: '2026-07-16T08:00:00Z',
  });

  // A reported post with a hold, a post taken down and a post marked deleted (CCB-S6-035), so
  // Reports, Evidence holds and the message actions can be seen with something in them.
  await seed(7, A, 'text', 'A post somebody reported from the public stream.', '2026-07-15T13:00:00Z');
  await seed(8, A, 'text', 'A post the operator took down.', '2026-07-15T14:00:00Z');
  await seed(9, A, 'text', 'A post the operator marked deleted.', '2026-07-15T15:00:00Z');
  const idOf = async (groupMsgId: number): Promise<number> =>
    Number(
      (await db.query<{ id: string }>('SELECT id FROM messages WHERE group_msg_id = $1', [groupMsgId]))
        .rows[0]?.id,
    );
  await createReport(db, {
    messageId: await idOf(7),
    reason: 'illegal',
    note: 'Seeded example of a report.',
    reporterHash: 'preview-reporter-hash',
    reporterSource: 'preview-source',
  });
  await placeHold(db, await idOf(7), 'report', new Date(Date.now() + 30 * 86400_000));
  await setModerationState(db, await idOf(8), 'rejected');
  await setDeletedById(db, await idOf(9), true);

  // A bot profile, so the Personality page (CCB-S4-029) has dials to render rather than
  // its empty state. Placeholder character, off-centre dials, so the preview shows what
  // a configured bot looks like instead of four identical sliders at 5.
  const previewBotId = await createBotOnboardingProfile(
    db,
    {
      slug: 'cinderella',
      displayName: 'CIND3R3LLA',
      // Asked for at creation since CCB-S5-009. This said "takes the shared default ... and
      // writes no override", which stopped being true at CCB-S5-030: the baseline is now what
      // the DISPLAY NAME derives, not the shared value, and `Cinderella` is not `CIND3R3LLA`,
      // so this bot DOES get a row and the console shows it as set by hand. That is useful
      // here and is left deliberately: with `SupportDesk` below following its own name, the
      // preview seeds one bot in each of the two states.
      wakeWord: 'Cinderella',
      enabled: true,
      createAddress: true,
      updateAddress: true,
      updateProfile: true,
      autoAcceptContacts: true,
      welcomeMessage: '',
      businessAddress: false,
      allowFiles: true,
      commandRegistryMode: 'cinderella_defaults',
      customCommands: [],
      useBotProfile: true,
      logContacts: true,
      logNetwork: false,
      groupInvitationMode: 'manual',
      expectedGroupRole: 'admin',
      roleVerificationRequired: true,
      policyActivationMode: 'manual',
      remoteCommandsEnabled: false,
      persistentChangesEnabled: false,
      contactRequestRetentionHours: 168,
      groupInvitationRetentionHours: 168,
      maxPendingContactRequests: 100,
      personality: { ...DEFAULT_PERSONALITY },
    },
    'admin-preview',
  );
  await updateBotPersonality(
    db,
    previewBotId,
    {
      baseCharacter:
        'A neon courier who lives in the wire, reads a room in one packet, and has never ' +
        'once been impressed by a cheap line.',
      // Passed explicitly, and it has to be (CCB-S4-034). `createBotOnboardingProfile`
      // above lets migration 031's column default seed the origin, and this call writes
      // every personality field, so leaving it out here would clear the history the row
      // was just created with and the Personality page would preview an empty field.
      origin: DEFAULT_ORIGIN,
      sharpness: 8,
      warmth: 4,
      humor: 7,
      permissiveness: 6,
    },
    'admin-preview',
  );

  // ── A SECOND BOT, SO THE SCOPE OF A LAW IS VISIBLE (CCB-S5-001) ─────────
  //
  // With one bot every law reads "shared: 1 bot" and the whole distinction the briefing
  // asks to be recognisable is invisible on the page. Two bots with opposite dials, and
  // one law set for one of them, is the smallest fixture that shows it.
  const supportBotId = await createBotOnboardingProfile(
    db,
    {
      slug: 'support-desk',
      displayName: 'SupportDesk',
      wakeWord: 'SupportDesk',
      enabled: true,
      createAddress: true,
      updateAddress: true,
      updateProfile: true,
      autoAcceptContacts: true,
      welcomeMessage: '',
      businessAddress: false,
      allowFiles: true,
      commandRegistryMode: 'cinderella_defaults',
      customCommands: [],
      useBotProfile: true,
      logContacts: true,
      logNetwork: false,
      groupInvitationMode: 'manual',
      expectedGroupRole: 'admin',
      roleVerificationRequired: true,
      policyActivationMode: 'manual',
      remoteCommandsEnabled: false,
      persistentChangesEnabled: false,
      contactRequestRetentionHours: 168,
      groupInvitationRetentionHours: 168,
      maxPendingContactRequests: 100,
      personality: { ...DEFAULT_PERSONALITY },
    },
    'admin-preview',
  );
  await updateBotPersonality(
    db,
    supportBotId,
    {
      baseCharacter:
        'Patient, unhurried, and entirely uninterested in being clever. Answers the question ' +
        'that was asked and then stops.',
      origin: DEFAULT_ORIGIN,
      sharpness: 2,
      warmth: 9,
      humor: 2,
      permissiveness: 3,
    },
    'admin-preview',
  );

  // One mood fixed for a group and one a member asked for, so that the page of moods shows both.
  {
    const at = new Date();
    const moods = await listMoods(db);
    const mood = (slug: string): number | null => moods.find((m) => m.slug === slug)?.id ?? null;
    await setMood(db, { botProfileId: previewBotId, groupId: 4, memberId: null, layer: 'fixed', moodId: mood('calm'), wish: null, setBy: 'panel', setterMemberId: null, at, endsAt: null });
    await setMood(db, { botProfileId: previewBotId, groupId: 4, memberId: 'member-alice', layer: 'asked', moodId: null, wish: 'like a pirate', setBy: 'member', setterMemberId: 'member-alice', at, endsAt: new Date(at.getTime() + 6 * 60 * 60_000) });
  }

  // One standard law switched off for the support bot, so the Book shows a real
  // deviation rather than an empty per-bot section.
  {
    const { rows } = await db.query<{ id: string; rule_text: string; enabled: boolean; ord: number; nameable: boolean }>(
      `SELECT id, rule_text, enabled, ord, nameable
         FROM cinderella_prompt_rules
        WHERE tier = 'standard' AND enabled = TRUE
        ORDER BY ord LIMIT 1`,
    );
    const target = rows[0];
    if (target) {
      await setOverrideRecorded(
        db,
        {
          botProfileId: supportBotId,
          ruleId: target.id,
          enabled: false,
          text: null,
          sharedText: target.rule_text,
          sharedEnabled: target.enabled,
          sharedOrd: Number(target.ord),
          sharedNameable: target.nameable,
        },
        'admin-preview',
      );
    }
  }



  const adminCfg: AdminConfig = {
    adminPort: PORT,
    adminUsername: 'operator',
    adminPasswordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
    sessionSecret: 'preview-session-secret-0123456789abcdef0123456789',
    publicOrigin: 'https://cinderella.example.org',
    rpId: 'cinderella.example.org',
    webauthnOrigin: 'https://cinderella.example.org',
    rpName: 'Cinderella Admin',
  };
  const cfg: Config = {
    botDisplayName: 'Cinderella',
    simplexDbPrefix: './state/simplex/cinderella',
    simplexFilesFolder: './state/files',
    groupName: 'cinderella-test',
    mediaRoot: resolve('./state/preview-media'),
    // Operator assets (CCB-S4-047), so the Recital page can actually take an image.
    assetRoot: resolve('./state/preview-assets'),
    // The music library (CCB-S5-044), so the Music page's upload and storage
    // figures act on a real tree rather than crashing on undefined.
    musicRoot: resolve('./state/preview-music'),
    // The bridge media tree (CCB-S5-064), so the Retention page's disk half reads a
    // real directory rather than crashing on undefined - which is exactly how the
    // page's first screenshot failed.
    bridgeMediaRoot: resolve('./state/preview-bridge-media'),
    // Seeded so the Backups page has a real run record to render (CCB-S4-014/015).
    backupStatusPath: process.env['BACKUP_STATUS_PATH'] ?? './state/backup-status.json',
    backupRequestPath: process.env['BACKUP_REQUEST_PATH'] ?? './state/backup-request',
    backupProgressPath: process.env['BACKUP_PROGRESS_PATH'] ?? './state/backup-progress.json',
    avatarPath: '',
    databaseUrl: 'postgres://cinderella:placeholder@127.0.0.1:5432/cinderella',
    logLevel: 'info',
  };
  const settings = await SettingsService.load(db, cfg.logLevel);
  const security = await SecurityService.load(db);

  // A search service with some history on it, so the Web Search page's diagnostics card can
  // be looked at in its POPULATED state rather than only in its "nothing is running" state
  // (CCB-S4-042). Nothing here reaches a network: the service is never asked to search.
  const previewSearch = new WebSearchService({
    settings: () => ({ ...WEB_SEARCH_DEFAULTS, apiKey: 'preview' }),
    // A provider and a scorer, so the RELEVANCE card can be looked at populated too
    // (CCB-S5-028). Both are local: nothing here reaches a network, and the scores are
    // manufactured rather than embedded, so the preview needs no model running.
    provider: {
      name: 'preview',
      label: 'Preview',
      capabilities: { requiresKey: false, keyUrl: '', note: '' },
      isConfigured: () => true,
      search: () =>
        Promise.resolve([
          {
            title: 'Protocol Amendments | Research Compliance Services',
            snippet: 'A protocol amendment is required whenever you change an approved study.',
            url: 'https://example.edu/protocol-amendments',
          },
        ]),
    },
    embed: {
      embedQuery: () => Promise.resolve([1, 0]),
      // 0.58: the score the real embedder gives the page that caused CCB-S5-028, which is
      // below the 0.70 floor. So the preview's card shows a search refused for irrelevance,
      // which is the state an operator most needs to recognise.
      embedDocuments: (texts) =>
        Promise.resolve(texts.map(() => [0.58, Math.sqrt(1 - 0.58 * 0.58)])),
    },
  });
  previewSearch.noteRefusedBeforeSearch('sexual-explicit');
  previewSearch.noteRefusedBeforeSearch('darknet');
  await previewSearch.search('which is correct for SimpleGo', {
    groupId: 1,
    memberId: 'preview-member',
  });
  setWebSearchService(previewSearch);

  // The registry, so the Book of Eli previews a real prompt and the Memory page can measure
  // one (CCB-S4-044). Without it both pages render their honest "nothing loaded" branch,
  // which is correct but is not what an operator is looking at the preview to see.
  setPromptRuleService(await PromptRuleService.load(db));

  registerNav();
  // ── TWO BOTS WITH DIFFERENT CAPABILITIES (CCB-S5-021) ────────────────────
  //
  // With every plugin in one deployment-wide state the Plugins page shows the same thing
  // for both bots, and the whole distinction the briefing asks to be visible is invisible.
  // Web search on for the deployment and OFF for SupportDesk is the smallest fixture that
  // shows all three states at once: on-and-inheriting, off-and-its-own, and the
  // deployment default they are read against.
  const plugins = await PluginService.load(db);
  await plugins.setEnabled(WEB_SEARCH_ID, true, 'admin-preview');
  await plugins.setEnabledForBot(supportBotId, WEB_SEARCH_ID, false, 'admin-preview');

  // ── A MUSIC LIBRARY THE PREVIEWED BOT CAN REACH (CCB-S5-044, D-220) ──────
  //
  // On for the primary only, with three tracks in one assigned playlist, so the
  // Assembled Word, the Personality page's voice block and the Memory page's
  // context-size card can be LOOKED AT carrying the DJ sheet - the surfaces the
  // D-220 audit found rendering "what she is told" with no library in it. The
  // file paths are placeholders: the preview counts rows and plays nothing.
  await plugins.setEnabledForBot(previewBotId, MUSIC_ID, true, 'admin-preview');
  const previewTracks = [
    { title: 'Glass Meridian', artist: 'Nightdrive Echo', genre: 'chillstep', durationSeconds: 251 },
    { title: 'Harbour Lights', artist: 'The Quay', genre: 'folk', durationSeconds: 200 },
    { title: 'Neon Causeway', artist: 'Volt Arcade', genre: 'synthwave', durationSeconds: 214 },
  ];
  const previewTrackIds: number[] = [];
  for (const t of previewTracks) {
    previewTrackIds.push(
      await insertTrack(db, {
        kind: 'music', title: t.title, artist: t.artist, album: null, genre: t.genre,
        durationSeconds: t.durationSeconds, filePath: `/placeholder/${t.title}.mp3`,
        fileSize: 6_000_000, mime: 'audio/mpeg', coverPath: null,
      }),
    );
  }
  const previewPlaylist = await createPlaylist(db, 'Evening Set');
  await setPlaylistTracks(db, previewPlaylist, previewTrackIds);
  await assignPlaylist(db, previewBotId, previewPlaylist);

  // ── A KNOWLEDGE BASE WITH SOMETHING IN IT (CCB-S5-022/023) ──────────────
  //
  // Two documents, one granted to the primary and one to neither, so the page shows the
  // three grant states and the diagnostics page has something to score. Ingested with the
  // REAL chunker and a deterministic stand-in embedder, so the preview needs no Ollama and
  // the chunk counts on the page are the counts the real chunker produces.
  await plugins.setEnabled(KNOWLEDGE_BASE_ID, true, 'admin-preview');

  // ── THE CHANNEL BRIDGE, POPULATED (CCB-S5-032, D-178) ─────────────────────
  //
  // The bridge's tables only fill from a live core's channel events, which the
  // preview does not have, so every card would render empty and the page could
  // only ever be read in its least interesting state. Seeded instead: a known
  // channel, one enabled mapping, a pending post, a forwarded post with its
  // STRUCTURED origin (so the forward log's channel filter can be OPERATED),
  // and one suppression. Placeholder names throughout; this repository is
  // public.
  await plugins.setEnabled(CHANNEL_BRIDGE_ID, true, 'admin-preview');
  await upsertBridgeChannel(db, {
    botProfileId: previewBotId,
    sourceGroupId: 901,
    channelName: 'TownCrier',
    link: 'https://simplex.chat/c#preview-placeholder-link',
  });
  const previewMappingId = await insertBridgeMapping(db, {
    botProfileId: previewBotId,
    sourceGroupId: 901,
    destGroupId: 4,
    intervalMinutes: 60,
    messageCount: 30,
    maxAgeHours: 24,
    maxRepeats: 3,
  });
  // ── THE CAPTURE ROOMS (CCB-S5-033, D-190) ────────────────────────────────
  //
  // Seeded through the REAL refresh with a fake source rather than by poking the index,
  // so the preview exercises `roomsOf` and `decideCapture` exactly as the runtime does.
  // Three rooms in the production shape: one shared by both bots (the conflict, which is
  // the thing that must be operable here), one held by one bot, and one whose membership
  // has ended and which nobody captures.
  await refreshCaptureRooms(
    {
      bots: [
        { botProfileId: previewBotId, simplexUserId: 1, displayName: 'CIND3R3LLA' },
        { botProfileId: supportBotId, simplexUserId: 2, displayName: 'SupportDesk' },
      ],
      listGroups: (uid) =>
        Promise.resolve(
          (uid === 1
            ? [
                { groupId: 4, localDisplayName: 'Cyb3rD3sk', status: 'connected' },
                { groupId: 1, localDisplayName: 'Cyb3rD3sk_old', status: 'removed' },
                { groupId: 6, localDisplayName: 'CIND3R3LLA', status: 'connected' },
                // Channels (CCB-S6-038): two the bridge knows, one whose joining never finished.
                { groupId: 901, localDisplayName: 'TownCrier', status: 'connected', link: 'https://simplex.chat/c#preview-placeholder-link' },
                { groupId: 902, localDisplayName: 'HarbourNotices', status: 'connected', link: 'https://simplex.chat/c#preview-placeholder-link-two' },
                { groupId: 903, localDisplayName: 'NightWatch', status: 'unknown', link: 'https://simplex.chat/c#preview-placeholder-link-three' },
              ]
            : [{ groupId: 5, localDisplayName: 'Cyb3rD3sk', status: 'connected' }]
          ).map((g: { groupId: number; localDisplayName: string; status: string; link?: string }) => ({
            groupId: g.groupId,
            localDisplayName: g.localDisplayName,
            membership: { memberStatus: g.status },
            ...(g.link ? { useRelays: true, viaGroupLinkUri: g.link } : {}),
          })) as unknown as T.GroupInfo[],
        ),
      listMembers: (_uid, groupId) => {
        const room = groupId > 900 ? `channel${String(groupId)}` : groupId === 6 ? 'C' : groupId === 1 || groupId === 4 || groupId === 5 ? 'A' : 'B';
        return Promise.resolve(
          Array.from({ length: 6 }, (_v, i) => ({ memberId: `prev-${room}-${String(i)}` })) as unknown as T.GroupMember[],
        );
      },
    },
    () => true,
    [],
  );

  const bridgePending = await insertBridgePost(db, {
    botProfileId: previewBotId,
    sourceGroupId: 901,
    sharedMsgId: 'preview-shared-1',
    itemId: 9001,
    text: 'Market day moves to Saturday this week. Stalls open at nine.',
    postedAt: new Date(Date.now() - 40 * 60_000),
  });
  void bridgePending;
  const bridgeForwarded = await insertBridgePost(db, {
    botProfileId: previewBotId,
    sourceGroupId: 901,
    sharedMsgId: 'preview-shared-2',
    itemId: 9002,
    text: 'The bakery reopens tomorrow after the oven repair.',
    postedAt: new Date(Date.now() - 3 * 3_600_000),
  });
  // Her side of the forward, archived exactly as the tick archives it: under the 'bridge'
  // category and CARRYING ITS CHANNEL (CCB-S5-043, D-215), so the preview can show the
  // publication switches acting on something real.
  const previewChannelKey = channelKeyFor(
    'https://simplex.chat/c#preview-placeholder-link',
    previewBotId,
    901,
  );
  const bridgePostedAt = new Date(Date.now() - 3 * 3_600_000);
  const bridgeAnnouncement = await insertBotMessage(db, {
    groupId: 4,
    groupMsgId: 90501,
    sharedMsgId: 'preview-sent-1',
    senderMemberId: 'preview-bot-member',
    senderDisplayName: 'CIND3R3LLA',
    sentAt: bridgePostedAt.toISOString(),
    text:
      'The bakery reopens tomorrow after the oven repair.\n' +
      `📣 From the channel TownCrier, ${bridgePostedAt.toISOString().slice(0, 10)}`,
    category: 'bridge',
    lang: 'en',
    searchBody:
      'The bakery reopens tomorrow after the oven repair. From the channel TownCrier',
    mentions: [],
    bridgeChannelKey: previewChannelKey,
    bridgeChannelName: 'TownCrier',
    rawJson: {},
  });
  await recordBridgeForward(db, {
    mappingId: previewMappingId,
    postId: bridgeForwarded.id,
    kind: 'featured',
    sentItemId: 501,
    sentSharedMsgId: 'preview-sent-1',
    origin: buildOrigin({
      channelKey: previewChannelKey,
      channelName: 'TownCrier',
      postedAt: bridgePostedAt,
      sharedMsgId: 'preview-shared-2',
    }),
    messageId: bridgeAnnouncement,
  });
  // A SECOND channel, so the per-channel switches and the block's selector have more than
  // one thing to choose between - the case the operator will actually be looking at.
  await upsertBridgeChannel(db, {
    botProfileId: previewBotId,
    sourceGroupId: 902,
    channelName: 'HarbourNotices',
    link: 'https://simplex.chat/c#preview-placeholder-link-two',
  });
  const harbourKey = channelKeyFor(
    'https://simplex.chat/c#preview-placeholder-link-two',
    previewBotId,
    902,
  );
  const harbourAt = new Date(Date.now() - 26 * 3_600_000);
  await insertBotMessage(db, {
    groupId: 4,
    groupMsgId: 90502,
    sharedMsgId: 'preview-sent-2',
    senderMemberId: 'preview-bot-member',
    senderDisplayName: 'CIND3R3LLA',
    sentAt: harbourAt.toISOString(),
    text:
      'The east pier is closed to vehicles until the resurfacing is finished.\n' +
      `📣 From the channel HarbourNotices, ${harbourAt.toISOString().slice(0, 10)}`,
    category: 'bridge',
    lang: 'en',
    searchBody:
      'The east pier is closed to vehicles until the resurfacing is finished. From the channel HarbourNotices',
    mentions: [],
    bridgeChannelKey: harbourKey,
    bridgeChannelName: 'HarbourNotices',
    rawJson: {},
  });
  // Signs that are black, as the real ones are: a channel's and a group's (CCB-S6-047).
  for (const [channelKey, groupId, colour] of [[previewChannelKey, 901, '#3ec1d3'], [null, 4, '#0a9be8']] as const) {
    const sign = await drawOwnSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#000"/><circle cx="48" cy="48" r="24" fill="none" stroke="${colour}" stroke-width="9"/></svg>`);
    await noteSource(db, { channelKey, groupId, image: `data:image/png;base64,${sign.toString('base64')}` });
  }
  // One channel published, one not, which is the state worth looking at: the page has to
  // make the difference legible and the block has to contain exactly one of them.
  await setChannelPublication(db, previewChannelKey, { publish: true }, 'preview');
  // An embed instance, so the Bridge page can offer a real snippet and the public block and
  // stream are both reachable in the preview. Without one, the snippet section renders its
  // "create an instance first" branch and the public surfaces 404, which is the state the
  // operator is least likely to be in and the one hardest to judge.
  // Two public names (CCB-S6-074): one in use, and one whose member has not been told.
  const inUse = await addPublicName(db, { name: 'Oda Reef', meaning: 'the author', about: 'Writes about harbours.' }, 'preview');
  const waiting = await addPublicName(db, { name: 'Corvane', meaning: 'the band', about: '' }, 'preview');
  await db.query("UPDATE cinderella_public_names SET checked_at = now(), created_at = now() - interval '9 days' WHERE id = ANY($1::int[])", [[inUse, waiting]]);
  await db.query("INSERT INTO cinderella_public_name_carriers (entry_id, bot_profile_id, group_id, member_id, group_name, failed_at) VALUES ($1, 1, 4, 'preview-carrier', 'Harbour Lights', now())", [waiting]);
  await proposeOwnName(db, { botProfileId: 1, groupId: 4, groupName: 'Harbour Lights', memberId: 'preview-proposer', displayName: 'Tamsin Ferro' }, 'the sculptor');
  const previewInstance = await createEmbedInstance(db, 'Preview archive');
  // A stream with every state a channel can be in (CCB-S6-038): in order, neither carried nor
  // public, ticked as a group and never joined, and left over.
  // Alice's picture, so that the archive shows one instead of a broken frame.
  mkdirSync(join(cfg.mediaRoot, '2026/07'), { recursive: true });
  writeFileSync(
    join(cfg.mediaRoot, '2026/07/4-placeholder.jpg'),
    await sharp({ create: { width: 640, height: 480, channels: 3, background: '#6b5b4a' } }).jpeg().toBuffer(),
  );
  const previewPicture = join(cfg.mediaRoot, 'preview-channel-poster.jpg');
  mkdirSync(cfg.mediaRoot, { recursive: true });
  writeFileSync(
    previewPicture,
    await sharp({ create: { width: 960, height: 540, channels: 3, background: '#1f6f8b' } }).jpeg().toBuffer(),
  );
  await setPostMedia(db, bridgeForwarded.id, { state: 'stored', path: previewPicture, mime: 'image/jpeg', size: 1 });
  await db.query('UPDATE cinderella_bridge_posts SET repeats_done = 1 WHERE id = $1', [bridgeForwarded.id]);
  await archiveCarriedPosts({ db, archiveMediaRoot: cfg.mediaRoot });
  const oldMarket = await ensureChannelPublication(db, 'link:preview-old-market', 'OldMarket');
  await setChannelPublication(db, 'link:preview-old-market', { publish: true }, 'preview');
  const crierId = (await ensureChannelPublication(db, previewChannelKey, 'TownCrier')).publicId;
  const harbourId = (await ensureChannelPublication(db, harbourKey, 'HarbourNotices')).publicId;
  const demoChat = await createEmbedInstance(db, 'Demo Chat', {
    ...DEFAULT_EMBED_SETTINGS,
    seamless: true,
    groupIds: [4, 5, 903],
    channelIds: [crierId, harbourId, oldMarket.publicId],
  });
  say(`  stream page:    http://127.0.0.1:${String(PORT)}/embeds/${demoChat.id}`);
  say(`  its stream:     http://127.0.0.1:${String(PORT)}/embed/${demoChat.id}?view=frame`);
  // The PORT this process actually bound, not the default: 8788 is regularly held by an
  // older preview, and printing a URL that reaches a DIFFERENT build is how "I looked" ends
  // up false in a way that feels true (D-212).
  say(`  public stream:  http://127.0.0.1:${String(PORT)}/embed/${previewInstance.id}`);
  say(`  channel block:  http://127.0.0.1:${String(PORT)}/embed/${previewInstance.id}/channels`);
  const bridgeSuppressed = await insertBridgePost(db, {
    botProfileId: previewBotId,
    sourceGroupId: 901,
    sharedMsgId: 'preview-shared-3',
    itemId: 9003,
    text: 'Last month: the well on the north road is closed for cleaning.',
    postedAt: new Date(Date.now() - 30 * 24 * 3_600_000),
  });
  await resolveBridgePost(db, bridgeSuppressed.id, 'aged-out', true, previewMappingId);
  const previewEmbed = (text: string): number[] => {
    const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    for (const token of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      let h = 0;
      for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) >>> 0;
      v[h % EMBEDDING_DIMENSIONS] = (v[h % EMBEDDING_DIMENSIONS] ?? 0) + 1;
    }
    const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
    return v.map((x) => x / norm);
  };
  const knowledge = new KnowledgeService({
    db,
    embedder: new Embedder({
      config: { baseUrl: 'http://127.0.0.1:11434', timeoutMs: 1000 },
      embedImpl: (inputs) => Promise.resolve(inputs.map((t) => previewEmbed(t))),
    }),
    settings: () => plugins.getKnowledge(),
    transaction: singleConnectionTransaction(db),
  });
  setKnowledgeService(knowledge);
  // Claude as in a new installation: no key, and nothing it could reach. What it would be asked is
  // answered here, so that the button for the test can be pressed (CCB-S6-066).
  process.env['SESSION_SECRET'] ??= 'a-secret-for-the-preview-and-for-nothing-else-0123';
  const claude = await ClaudeThinker.load(db, { secure: false, fetchImpl: madeUpClaude });
  setClaude(claude);
  await AiRuntimeService.load(db, { enabled: false, baseUrl: 'http://127.0.0.1:11434', model: 'qwen3:14b', timeoutMs: 1000 }, { claude, fetchImpl: () => Promise.reject(new Error('no model server in the preview')) });
  const KB_DOCS: [string, string][] = [
    [
      'The Active User Scheduler',
      [
        '# The Active User Scheduler',
        '',
        'Every SimpleX command issued by any hosted bot goes through the ActiveUserScheduler.',
        'It serializes them, because the core has one active user at a time.',
        '',
        '## An explicit user id is not an exemption',
        '',
        'apiListGroups takes a user id and the core CHECKS it against the active user,',
        'refusing with differentActiveUser when they differ. Naming a user makes a command',
        'refusable, not unmisroutable.',
      ].join(String.fromCharCode(10)),
    ],
    [
      'Media at rest',
      [
        '# Media at rest',
        '',
        'Originals are encrypted with AES-256-GCM under a dedicated MEDIA_SECRET.',
        'Rotating that secret destroys the archive: there is no key history.',
      ].join(String.fromCharCode(10)),
    ],
  ];
  for (const [title, text] of KB_DOCS) {
    const stored = await upsertDocument(db, {
      title,
      sourceName: `${title.toLowerCase().replace(/[^a-z]+/g, '-')}.md`,
      contentType: 'text/markdown',
      body: text,
      checksum: checksumOf(text),
    });
    await knowledge.ingest(stored.id);
    // Only the FIRST document is granted, and only to the primary: the page has to show
    // "given", "not given" and the per-bot difference at once.
    if (title.startsWith('The Active')) await setGrant(db, stored.id, previewBotId, true);
  }

  // ── THE PREVIEW STARTS COLD (CCB-S5-024, D-178) ──────────────────────────
  //
  // Seeding runs in the same process that then serves, so every per-bot cache is WARM by the
  // time the first request arrives: the seed wrote through the services, and the services
  // remember. Production is the opposite. It boots, and the first request an operator makes
  // is the first read of everything.
  //
  // That difference shipped a defect: the Interaction page rendered SHARED values under a
  // bot's name on a cold cache, and the preview could never show it, because in the preview
  // the cache was never cold. So the seeding ends by dropping what it warmed.
  //
  // This does not make the preview equal to production - see D-178 for what it still cannot
  // show - but it removes one whole class of "worked here, failed there" rather than leaving
  // it as a caveat nobody remembers at the moment they are looking at a green page.
  plugins.invalidate();

  // ── THE QUEUE RUNS HERE TOO (CCB-S5-024, D-178) ──────────────────────────
  //
  // Without it an uploaded document sat at `pending` for ever and the preview could show
  // that a document was STORED but never that it was INGESTED, which is most of what the
  // page is about. A preview that stops one step short of the thing being verified is a
  // preview that produces confident, incomplete evidence.
  await startQueue({ db });

  // ── TWO REJECTED ANSWERS, SO THE CARD CAN BE SEEN POPULATED (CCB-S5-031) ──
  //
  // The name guard's Diagnostics card is fed by an in-memory log that only fills when a real
  // model returns a reply containing a member's display name, and the preview has no model.
  // Without a seed the card can only ever be read in its empty state, which is the "rendering
  // a page is not verifying it" trap D-178 records: the interesting half is the populated
  // table, the two cost labels and the amber that marks a lost answer.
  //
  // Placeholder names, like every other seeded row here, because this repository is public.
  // One of each cost, because the whole point of the field is that they are not the same
  // failure.
  recordBlockedName({
    at: Date.now() - 9 * 60_000,
    botProfileId: previewBotId,
    kind: 'conversation',
    literal: 'BeamingRiver',
    cost: 'silence',
    text: 'BeamingRiver, the archive has three moments matching that.',
  });
  recordBlockedName({
    at: Date.now() - 2 * 60_000,
    botProfileId: previewBotId,
    kind: 'retort',
    literal: 'QuietHarbour',
    cost: 'draft',
    text: 'Not my name, QuietHarbour, and you know it.',
  });

  const app = buildServer({
    db,
    adminCfg,
    // The preview's own transaction, so a route that must be atomic can actually be PRESSED
    // here (CCB-S5-054). Without it the Retention page's Sweep button would reach the pool,
    // which in the preview points at a placeholder URL - a control that renders and cannot
    // work, which is the exact shape D-162 exists to stop.
    transaction: async (fn) => {
      await db.query('BEGIN');
      try {
        const out = await fn(db);
        await db.query('COMMIT');
        return out;
      } catch (err) {
        await db.query('ROLLBACK');
        throw err;
      }
    },
    mediaRoot: cfg.mediaRoot,
    settings,
    security,
    cfg,
    plugins,
    registerViews: registerAdminViews,
  });
  // ── A WAY IN, FOR THE PREVIEW ONLY (CCB-S5-036, D-194) ────────────────────
  //
  // D-178 says a control is verified when it has been OPERATED, and D-162 says a harness
  // cannot see what an operator sees. Both have been quoted at three briefings in a row while
  // the console could only be opened by typing a password into a form - which is not something
  // to do, so the browser half of "operate it" kept going undone and kept being reported as
  // undone.
  //
  // This route mints a session and redirects to the dashboard. It exists ONLY in this script:
  // it is not in `src/`, so it cannot reach a deployment, and the server it runs on binds
  // 127.0.0.1 with a throwaway password and a throwaway session secret. The product's own
  // login is untouched and still the only way into a real console.
  app.get('/preview-login', async (_req, reply) => {
    const previewSessions = new SessionStore(db, () => ({
      idleMs: 8 * 3600000,
      absoluteMs: 24 * 3600000,
    }));
    const created = await previewSessions.create('operator', 'password');
    // `signed` because `readSession` calls `unsignCookie` and rejects anything unsigned, and
    // `secure` as the product sets it: a browser takes it over plain http from 127.0.0.1, and a
    // `__Host-` cookie without it nowhere.
    reply.setCookie('__Host-cinderella_session', created.id, {
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      signed: true,
      maxAge: 8 * 3600,
    });
    return reply.redirect('/dashboard');
  });

  return { app, db, botIds: [previewBotId, supportBotId], password: PASSWORD };
}
