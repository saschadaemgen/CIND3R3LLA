/**
 * Cinderella entrypoint.
 *
 * Cinderella is the tireless worker: first into the group, never resting,
 * capturing everything opted-in members contribute so it can later be
 * republished as a consent-gated public archive.
 *
 *   node dist/index.js            → run the capture bot (long-lived)
 *   node dist/index.js --check    → validate config and exit 0 (Stage 0 check)
 *
 * Capture pipeline: connect the embedded SimpleX core, persist each received
 * group message to PostgreSQL (with extracted links and FTS), and download any
 * attached file into the media store, recording its path.
 */

import {
  loadAdminConfig,
  loadConfig,
  embeddingConfig,
  isSecureInstallation,
  loadLocalAiConfig,
  redactConfig,
  redactLocalAiConfig,
  type Config,
  type LocalAiConfig,
} from './config.js';
import { log, setLogLevel } from './log.js';
import { startRuntimeHost, type HostedBot, type RuntimeHost } from './bot/runtime/host.js';
import { setRuntimeAdminHandle } from './bot/runtime/admin-actions.js';
import { describeChatError } from './bot/runtime/chat-error.js';
import { registerContactRequestListener } from './profiles/contact-requests.js';
import { registerGroupInvitationListener } from './profiles/group-invitations.js';
import { setCoreDeletePort, setCoreTidyPort } from './bot/core-delete.js';
import { enqueueCoreTidy } from './queue/jobs/core-tidy.js';
import { enforcementAvailable, liveEnforcementPort, setEnforcementHandle } from './bot/enforcement.js';
import { flushAvatarToGroups } from './bot/avatar.js';
import { sendViaRuntime } from './bot/send.js';
import { moveOriginals } from './bot/originals.js';
import { settleNameMarks } from './members/name-marks.js';
import { sdkRecitalPort, setRecitalSendPort } from './bot/recital-port.js';
import { bridgeSendPort, sdkBridgePort, setBridgeSendPort } from './bot/bridge-port.js';
import { musicSendPort, sdkMusicPort, setMusicSendPort } from './bot/music-port.js';
import { setFileWatchDeps } from './queue/jobs/file-watch.js';
import { registerBridgeIntake, bridgeMediaStore } from './plugins/channel-bridge/intake.js';
import type { BridgeDeps } from './plugins/channel-bridge/service.js';
import { CHANNEL_BRIDGE_ID } from './plugins/channel-bridge/plugin.js';
import { CAPTURE_ID } from './plugins/capture/plugin.js';
import { noteListedSources } from './plugins/channel-bridge/looks.js';
import { noteJoinedChannels } from './plugins/channel-bridge/membership.js';
import { isChannelRecord } from './capture/rooms.js';
import { refreshCaptureRooms, setRoomRefresher, shouldCapture } from './capture/room-service.js';
import { setGroupSizeSource } from './capture/group-size.js';
import { watchArrivals } from './plugins/welcome/trigger.js';
import { resolveWelcomeSettings } from './plugins/welcome/settings.js';
import { botGroupSummaries, membershipIsCurrent } from './capture/room-service.js';
import {
  membershipIsRecorded,
  recordMembershipChange,
  type MembershipHow,
} from './db/group-memberships.js';
import { listCaptureAssignments } from './db/capture-assignments.js';
import { seedBridgeTick, setBridgeJobDeps } from './queue/jobs/bridge.js';
import { seedMusicTick, setMusicJobDeps } from './queue/jobs/music.js';
import {
  botMusicView,
  latestMemberAudio,
  playMemberUpload,
  playTrackToGroup,
  type Answering,
  type MusicDeps,
} from './plugins/music/service.js';
import {
  assignmentsForBot as musicAssignmentsForBot,
  findTrackForBot,
  libraryForBot,
  playedLastInGroup,
  versionsOfTitleForBot,
  getTrack as musicGetTrack,
  libraryFactsForBot as musicLibraryFactsForBot,
  lastPlayedInGroup as musicLastPlayedInGroup,
  nextTrackByArtistForBot,
  nextTrackByGenreForBot,
  nextTrackForBot,
  nextTrackFromPlaylistForBot,
  tracksByGenreForBot as musicTracksByGenreForBot,
  playlistTracks as musicPlaylistTracks,
  trackReachableByBot,
} from './plugins/music/store.js';
import { MUSIC_ID, MUSIC_UPLOADS_ID } from './plugins/music/plugin.js';
import { status as webStatus } from './web/status.js';
import { RECITAL_JOB, setRecitalJobDeps } from './queue/jobs/recital.js';
import {
  startRecital,
  type RecitalDeps,
} from './interaction/recital-service.js';
import { recitalSendPort } from './bot/recital-port.js';
import { enqueueJob } from './queue/store.js';
import { registerCapture } from './capture/handler.js';
import { ApprovalChat } from './consent/approval-chat.js';
import { NOTIFY_SETTING, runNotices, writeToOperator, type NoticeChannel } from './consent/approval-notices.js';
import { isClaudeModel } from './interaction/claude/catalog.js';
import { outsideModelFor } from './interaction/claude/groups.js';
import { PublicNameKeeper, publicNameKeeper, setPublicNameKeeper } from './members/public-names.js';
import { setTermsAnnouncer, TermsAnnouncer, termsAnnouncer } from './consent/terms-announce.js';
import { sdkTermsPort } from './bot/terms-port.js';
import { ClaudeThinker, setClaude } from './interaction/claude/service.js';
import { OUTAGE_SETTING, readTold, startModelWatch } from './interaction/model-watch.js';
import { makeApprovalTransport } from './bot/approval-port.js';
import { parseDirectText } from './bot/parse.js';
import { formatOutbound } from './interaction/reply.js';
import { getSetting, setSetting } from './db/settings.js';
import { makePersistenceHooks } from './capture/persist.js';
import { withBotCapture, type BotReplyMeta } from './capture/bot-message.js';
import { checkPublishedMedia } from './media/pipeline.js';
import { hintAboutPicture, pictureHintText } from './consent/picture-hint.js';
import { hintAboutReactions, reactionHintText, sendPrivately, type PrivateSend } from './consent/reaction-hint.js';
import { attemptPrivate } from './bot/welcome-port.js';
import { describeMediaEncryption } from './media/at-rest.js';
import { sampleEncryptedOriginal } from './media/at-rest-check.js';
import { consentCommandsFor } from './consent/commands.js';
import type { CapturedMessage } from './capture/message.js';
import { assertDbReachable, closePool, getPool, withTransaction } from './db/pool.js';
import { markInterruptedMediaReceipts, setMemberCategory } from './db/messages.js';
import { keepPrivate } from './db/limits.js';
import { SettingsService } from './settings/service.js';
import { SecurityService } from './security/settings.js';
import { ArchiveService } from './archive/settings.js';
import { InteractionService, fillPersona } from './interaction/settings.js';
import { InteractionEngine, type MusicOps } from './interaction/engine.js';
import { talkLine } from './interaction/help.js';
import type { SentRef } from './interaction/her-messages.js';
import {
  aiRuntimeSnapshot,
  AiRuntimeService,
  currentReplyModel,
  thinksOutside,
  personalizeAiReply,
} from './interaction/ai-runtime.js';
import { activeResolverName } from './interaction/resolver.js';
import { RuntimePolicyService } from './profiles/runtime-policy.js';
import {
  BotPersonalityService,
  currentBotPersonality,
  setBotPersonalityService,
  warmBotPersonality,
} from './profiles/bot-personality.js';
import {
  PromptRuleService,
  currentPromptRules,
  setPromptRuleService,
  warmPromptRules,
} from './interaction/prompt-rule-service.js';
import {
  ModerationService,
  currentModerationRules,
  setModerationService,
  warmModerationRules,
} from './moderation/service.js';
import { PluginService } from './plugins/service.js';
import { KnowledgeService, setKnowledgeService } from './knowledge/service.js';
import { askYouTube, setVideoAsk } from './media/video-playable.js';
import { startStillRenewal } from './media/video-stills.js';
import { Embedder } from './knowledge/embed.js';
import { KNOWLEDGE_BASE_ID } from './plugins/knowledge-base/plugin.js';
import { CryptoPriceService } from './plugins/crypto-prices/service.js';
import { providerKeyStatus } from './plugins/crypto-prices/settings.js';
import { CRYPTO_PRICES_ID } from './plugins/crypto-prices/plugin.js';
import { WEB_SEARCH_ID } from './plugins/web-search/plugin.js';
import { WebSearchService, setWebSearchService } from './plugins/web-search/service.js';
import { startAdminServer } from './web/server.js';
import { pulse } from './live/pulse.js';
import { status } from './web/status.js';
import { registerAdminViews } from './web/views/index.js';
import { enqueueModerationExpiry, startQueue, stopQueue } from './queue/index.js';
import { resweepOverdueMutes } from './queue/jobs/moderation-expiry.js';
import { listOverdueSanctions } from './moderation/store.js';
import { startDestructionSweeper } from './archive/sweeper.js';
import { retentionRunner, startRetentionSweeper } from './archive/retention.js';
import { endMoodsThatAreOver } from './db/moods.js';
import { herTimeZone } from './interaction/her-day.js';

function runConfigCheck(cfg: Config, localAi: LocalAiConfig): void {
  log.info('Configuration loaded:', redactConfig(cfg));
  log.info('Local AI configuration:', redactLocalAiConfig(localAi));
  log.info('Config valid. Exiting 0.');
}

/** Ensures the archive DB is reachable and the schema has been migrated. */
async function assertDbReady(): Promise<void> {
  try {
    await assertDbReachable();
  } catch (err) {
    throw new Error(
      `Cannot reach PostgreSQL — check DATABASE_URL. (${err instanceof Error ? err.message : String(err)})`,
    );
  }
  const { rows } = await getPool().query<{ t: string | null }>(
    `SELECT to_regclass('public.messages') AS t`,
  );
  if (!rows[0]?.t) {
    throw new Error('Archive schema is not initialized. Run: npm run migrate');
  }
}

/**
 * Logs which groups each hosted bot is in (capture only works there).
 *
 * Per bot since CCB-S5-001, because "the bot is in 3 groups" is not a fact about the
 * deployment any more: a bot in no groups is the thing worth warning about, and one bot
 * being in two would hide another being in none.
 */
async function reportGroups(host: RuntimeHost, cfg: Config): Promise<void> {
  for (const bot of host.bots) {
    try {
      // Through the runtime, which schedules it as this bot: a bare call is refused with
      // `differentActiveUser` for every bot that is not the active one (CCB-S5-018).
      const all = await host.runtime.listGroups(bot.simplexUserId);
      // ── ENDED MEMBERSHIPS ARE NOT GROUPS THE BOT IS IN (CCB-S5-034, D-192) ──
      //
      // `apiListGroups` returns records for memberships that are OVER, and this line printed
      // every one of them as though it were current. The operator removed the bot from a
      // group, saw it still listed here and on the dashboard, and spent a week chasing
      // groups he did not have - and everyone advising him chased the wrong cause, because
      // the surface said something untrue.
      //
      // Production held six records for one bot in three rooms, of which exactly one
      // membership was current. The ended ones are still worth stating, because they are why
      // the core's own count is larger than the truth, but they are stated AS ended.
      const groups = all.filter((g) => membershipIsCurrent(g.membership?.memberStatus));
      const ended = all.length - groups.length;
      const endedNote =
        ended === 0
          ? ''
          : ` (${String(ended)} record(s) of memberships that have ENDED are not listed; ` +
            `clear them under Publishing, Archive, Rooms and bots)`;
      if (groups.length === 0) {
        log.warn(
          `Bot "${bot.config.displayName}" is not a member of any group yet${endedNote}. ` +
            'Join one with: npm run connect -- "<simplex group link>"',
        );
        continue;
      }
      // The GROUP'S name, not the core's local alias: `localDisplayName` carries the `_1`
      // disambiguator from UNIQUE (user_id, local_display_name) and names nothing outside
      // this database, which is what the operator was shown for a week (D-193).
      const names = groups.map((g) => g.groupProfile?.displayName || g.localDisplayName).join(', ');
      log.info(
        `Bot "${bot.config.displayName}" is in ${groups.length} group(s): ${names}${endedNote}`,
      );
      if (
        cfg.groupName &&
        !groups.some(
          (g) => g.localDisplayName === cfg.groupName || g.groupProfile?.displayName === cfg.groupName,
        )
      ) {
        log.warn(
          `GROUP_NAME="${cfg.groupName}" does not match any group "${bot.config.displayName}" ` +
            `has joined.`,
        );
      }
    } catch (err) {
      // The real error, not the SDK's pointer to it (CCB-S5-018). This is the second of two
      // places that read the groups per bot and the second that printed "see chatError
      // property" at an operator.
      log.warn(
        `Could not list groups for "${bot.config.displayName}": ${describeChatError(err)}`,
      );
    }
  }
}

/**
 * Everything one hosted bot needs that is not the bot itself.
 *
 * Built once and shared, because none of it is per bot: the market data, the search
 * provider and the plugin registry are deployment-wide services, and giving each bot its
 * own would multiply the provider calls and the caches for no gain. What IS per bot -
 * the character, the laws, the ladders, the conversation state, the reply budget - lives
 * inside the graph {@link buildBotGraph} builds.
 */
interface BotGraphDeps {
  cfg: Config;
  interaction: InteractionService;
  plugins: PluginService;
  prices: CryptoPriceService;
  webSearch: WebSearchService;
  knowledge: KnowledgeService;
  host: RuntimeHost;
}

/** One bot's engine and the recital dependencies that reach it. */
interface BotGraph {
  bot: HostedBot;
  engine: InteractionEngine;
  recitalDeps: () => Omit<RecitalDeps, 'db'>;
}

/**
 * Build the whole conversational graph for ONE bot (CCB-S5-001).
 *
 * ── WHY THIS IS A FUNCTION NOW ───────────────────────────────────────────────
 *
 * It used to be the body of `startCaptureWorker`, because there was one bot and therefore
 * one engine, one consent handler, one capture registration and one set of hooks. Every
 * one of those is per bot: an engine holds the conversation state, the follow-up windows
 * and the reply budgets, so two bots sharing one would let a member's reply to bot A open
 * a follow-up window on bot B, and would spend one budget on two groups.
 *
 * Nothing in here is shared between bots except the services passed in, and that is the
 * property the isolation checks assert.
 */
/**
 * The bridge's dependencies (CCB-S5-032), one factory for both consumers: the
 * per-bot intake (which binds THIS bot's FileReceiver for media) and the queue
 * jobs (which never store media and pass null). Everything is read LIVE - the
 * per-bot switch, the persona lines, the file bound - so a console change takes
 * effect on the next tick rather than the next boot.
 */
function makeBridgeDeps(
  interaction: InteractionService,
  plugins: PluginService,
  storeMedia: BridgeDeps['storeMedia'],
  bridgeMediaRoot: string | null,
  archiveMediaRoot: string,
): BridgeDeps {
  const linesFor = (botProfileId: number): ReturnType<BridgeDeps['linesFor']> => {
    // THIS bot's persona in ITS default language (CCB-S5-006): the strings are
    // per bot, and the bridge has no member message to pick a language from, so
    // the bot's configured default is the honest choice.
    const s = interaction.get(botProfileId);
    const strings = s.persona[s.defaultLanguage] ?? s.persona['en'];
    const when = (postedAt: Date): string =>
      `${postedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    return {
      lang: s.defaultLanguage,
      attributionFor: (channel, postedAt) =>
        fillPersona(strings?.bridgeAttribution ?? '', { channel, when: when(postedAt) }),
      remainderLine: (channel, n) => fillPersona(strings?.bridgeMore ?? '', { channel, n }),
    };
  };
  return {
    db: getPool(),
    port: () => bridgeSendPort(),
    isEnabledFor: (botProfileId) => plugins.isEnabledFor(botProfileId, CHANNEL_BRIDGE_ID),
    linesFor,
    storeMedia,
    maxFileBytes: () => plugins.channelBridgeSettings().maxFileBytes,
    // Read per tick like the file bound, so the operator's save on the Retention page
    // takes effect on the next tick rather than the next boot (CCB-S5-064).
    mediaRetention: () => {
      const s = plugins.channelBridgeSettings();
      return { enabled: s.mediaRetentionEnabled, days: s.mediaRetentionDays };
    },
    mediaRoot: bridgeMediaRoot,
    archiveMediaRoot,
  };
}

function makeMusicDeps(
  cfg: Config,
  interaction: InteractionService,
  plugins: PluginService,
): MusicDeps {
  return {
    db: getPool(),
    port: () => musicSendPort(),
    isEnabledFor: (botProfileId) => plugins.isEnabledFor(botProfileId, MUSIC_ID),
    uploadsEnabledFor: (botProfileId) => plugins.isEnabledFor(botProfileId, MUSIC_UPLOADS_ID),
    langFor: (botProfileId) => interaction.get(botProfileId).defaultLanguage,
    musicRoot: cfg.musicRoot,
    settings: () => plugins.musicSettings(),
    onFault: (message) => webStatus.error(message),
  };
}

/** Her title song, as its versions are named in the library (CCB-S6-008). */
const TITLE_SONG = 'book of eli';

/** The version whose own name the request carries: "cyberpunk", "frankenstein", "awake". */
function namedVersion<T extends { title: string }>(versions: T[], words: string): T | undefined {
  const common = new Set('play spiel the your title song track version remix rmx mix book of eli cind3r3lla dein deinen bitte please again'.split(' '));
  const wanted = words.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !common.has(w));
  return versions.find((v) => wanted.some((w) => v.title.toLowerCase().includes(w)));
}

/**
 * The MUSIC lane's operations for ONE bot (CCB-S5-044): thin verbs over the
 * service, scoped so a bot can only see and play its own assignments - the
 * absent-capability property the harness mutates.
 */
function musicOpsFor(
  cfg: Config,
  interaction: InteractionService,
  plugins: PluginService,
  botProfileId: number,
  /** The message every song of these answers, when one was asked for (CCB-S6-050). */
  answering?: Answering,
): MusicOps {
  const deps = makeMusicDeps(cfg, interaction, plugins);
  return {
    inReplyTo: (itemId, stillThere) => musicOpsFor(cfg, interaction, plugins, botProfileId, { itemId, stillThere }),
    view: () => botMusicView(deps, botProfileId),
    library: () => libraryForBot(deps.db, botProfileId),
    playedLast: (groupId: number, most: number) => playedLastInGroup(deps.db, botProfileId, groupId, most),
    titleSong: async () => {
      const versions = await versionsOfTitleForBot(deps.db, botProfileId, 0, TITLE_SONG);
      const artist = versions[0]?.artist;
      return artist ? { artist, count: versions.length } : null;
    },
    playTitleSong: async (groupId: number, words: string) => {
      const versions = await versionsOfTitleForBot(deps.db, botProfileId, groupId, TITLE_SONG);
      const track = namedVersion(versions, words) ?? versions[0];
      if (track === undefined) return 'empty' as const;
      const out = await playTrackToGroup(deps, botProfileId, groupId, track, {
        requested: true,
        assignmentId: null,
        answering,
      });
      return out.busy
        ? ('busy' as const)
        : out.sent
          ? ('sent' as const)
          : out.failed === true
            ? ('send-failed' as const)
            : ('unavailable' as const);
    },
    tracksOf: async (name: string) => {
      const assignments = await musicAssignmentsForBot(deps.db, botProfileId);
      const hit = assignments.find((a) => a.playlistName.toLowerCase() === name.toLowerCase())
        ?? assignments.find((a) => a.playlistName.toLowerCase().includes(name.toLowerCase()));
      if (hit === undefined) return null;
      const tracks = await musicPlaylistTracks(deps.db, hit.playlistId);
      return {
        playlist: hit.playlistName,
        items: tracks.map((t) => ({ id: t.id, title: t.title })),
        total: tracks.length,
      };
    },
    playById: async (groupId: number, trackId: number) => {
      // The number came out of a list SHE showed, and the boundary still holds:
      // a stale context or a crafted number must not reach past the assignments.
      if (!(await trackReachableByBot(deps.db, botProfileId, trackId))) return 'unknown' as const;
      const track = await musicGetTrack(deps.db, trackId);
      if (track === null) return 'unknown' as const;
      const out = await playTrackToGroup(deps, botProfileId, groupId, track, {
        requested: true,
        assignmentId: null,
        answering,
      });
      return out.busy
        ? ('busy' as const)
        : out.sent
          ? ('sent' as const)
          : out.failed === true
            ? ('send-failed' as const)
            : ('unavailable' as const);
    },
    playFromPlaylist: async (groupId: number, name: string) => {
      // Per-room ADVANCE (D-222): two members asking minutes apart get two
      // different tracks, and the playlist plays through before repeating.
      const track = await nextTrackFromPlaylistForBot(deps.db, botProfileId, groupId, name);
      if (track === null) return 'empty' as const;
      const out = await playTrackToGroup(deps, botProfileId, groupId, track, {
        requested: true,
        assignmentId: null,
        answering,
      });
      return out.busy
        ? ('busy' as const)
        : out.sent
          ? ('sent' as const)
          : out.failed === true
            ? ('send-failed' as const)
            : ('unavailable' as const);
    },
    facts: async () => {
      // Per BOT, not per deployment (D-220): the DJ sheet must describe what
      // SHE can reach, or a second bot advertises genres it cannot play.
      const f = await musicLibraryFactsForBot(deps.db, botProfileId);
      return {
        tracks: f.tracks,
        genres: f.genres, // {name, count}: the cards need the counts (D-221)
        playlists: (await musicAssignmentsForBot(deps.db, botProfileId)).length,
      };
    },
    playByGenre: async (groupId: number, genre: string) => {
      const track = await nextTrackByGenreForBot(deps.db, botProfileId, groupId, genre);
      if (track === null) return 'empty' as const;
      const out = await playTrackToGroup(deps, botProfileId, groupId, track, {
        requested: true,
        assignmentId: null,
        answering,
      });
      return out.busy
        ? ('busy' as const)
        : out.sent
          ? ('sent' as const)
          : out.failed === true
            ? ('send-failed' as const)
            : ('unavailable' as const);
    },
    playByTitle: async (groupId: number, title: string) => {
      const track = await findTrackForBot(deps.db, botProfileId, title);
      if (track === null) return 'unknown' as const;
      const out = await playTrackToGroup(deps, botProfileId, groupId, track, {
        requested: true,
        assignmentId: null,
        answering,
      });
      return out.busy
        ? ('busy' as const)
        : out.sent
          ? ('sent' as const)
          : out.failed === true
            ? ('send-failed' as const)
            : ('unavailable' as const);
    },
    playByArtist: async (groupId: number, artist: string) => {
      const track = await nextTrackByArtistForBot(deps.db, botProfileId, groupId, artist);
      if (track === null) return 'empty' as const;
      const out = await playTrackToGroup(deps, botProfileId, groupId, track, {
        requested: true,
        assignmentId: null,
        answering,
      });
      return out.busy
        ? ('busy' as const)
        : out.sent
          ? ('sent' as const)
          : out.failed === true
            ? ('send-failed' as const)
            : ('unavailable' as const);
    },
    playNext: async (groupId: number) => {
      // What "next" follows (D-222): the room's last play - its genre when it
      // has one, else anything reachable - through the same per-room advance,
      // so the just-played track is the last candidate to come around again.
      const last = await musicLastPlayedInGroup(deps.db, botProfileId, groupId);
      if (last === null) return 'empty' as const;
      const firstGenre = last.genre?.split(',')[0]?.trim();
      const track =
        firstGenre !== undefined && firstGenre !== ''
          ? ((await nextTrackByGenreForBot(deps.db, botProfileId, groupId, firstGenre)) ??
            (await nextTrackForBot(deps.db, botProfileId, groupId)))
          : await nextTrackForBot(deps.db, botProfileId, groupId);
      if (track === null) return 'empty' as const;
      const out = await playTrackToGroup(deps, botProfileId, groupId, track, {
        requested: true,
        assignmentId: null,
        answering,
      });
      return out.busy
        ? ('busy' as const)
        : out.sent
          ? ('sent' as const)
          : out.failed === true
            ? ('send-failed' as const)
            : ('unavailable' as const);
    },
    tracksOfGenre: async (genre: string) => {
      const tracks = await musicTracksByGenreForBot(deps.db, botProfileId, genre);
      if (tracks.length === 0) return null;
      return {
        genre,
        items: tracks.map((t) => ({ id: t.id, title: t.title })),
        total: tracks.length,
      };
    },
    playSomething: async (groupId: number) => {
      const track = await nextTrackForBot(deps.db, botProfileId, groupId);
      if (track === null) return 'empty' as const;
      const out = await playTrackToGroup(deps, botProfileId, groupId, track, {
        requested: true,
        assignmentId: null,
        answering,
      });
      return out.busy
        ? ('busy' as const)
        : out.sent
          ? ('sent' as const)
          : out.failed === true
            ? ('send-failed' as const)
            : ('unavailable' as const);
    },
    uploadLimitBytes: () => plugins.musicSettings().memberUploadMaxBytes,
    playUpload: async (groupId: number, senderMemberId: string) => {
      if (!deps.uploadsEnabledFor(botProfileId)) return 'off' as const;
      const file = await latestMemberAudio(deps.db, groupId, senderMemberId);
      const out = await playMemberUpload(deps, botProfileId, groupId, file, answering);
      if (out.ok) return 'sent' as const;
      switch (out.refusal) {
        case 'capability-off': return 'off' as const;
        case 'no-file': return 'no-file' as const;
        case 'not-audio': return 'not-audio' as const;
        case 'too-large': return 'too-large' as const;
        default: return 'unavailable' as const;
      }
    },
  };
}

/** Somebody who is in the group, and not one who was invited or has left. An allow-list, like every one of its kind. */
const IS_HERE: ReadonlySet<string> = new Set(['connected', 'complete', 'announced', 'introduced', 'intro-inv', 'accepted', 'creator']);

function buildBotGraph(bot: HostedBot, deps: BotGraphDeps): BotGraph {
  const { cfg, interaction, plugins, prices, webSearch } = deps;
  const botProfileId = bot.config.botProfileId;
  const hooks = makePersistenceHooks(cfg);

  /**
   * The one place her own messages become archive rows (CCB-S3-007). Both reply
   * paths — the dialogue engine and the slash commands — go through this, for
   * the same reason they already share one transport: two capture sites would
   * be two chances for her side of a conversation to go missing.
   *
   * The placeholder is read live from the persona settings, so an operator who
   * rewrites "that member" sees it take effect on the next reply.
   */
  const placeholderFor = (lang: string): string => {
    // THIS bot's persona (CCB-S5-006): the strings are per bot, so a placeholder read from
    // the shared record would be another bot's wording.
    const p = interaction.get(botProfileId).persona;
    return (
      p[lang]?.redactedMember ??
      p[interaction.get(botProfileId).defaultLanguage]?.redactedMember ??
      p['en']?.redactedMember ??
      'that member'
    );
  };

  /**
   * The outbound transport, bound to THIS bot.
   *
   * Serialized by the active-user scheduler, held until the core is ready (D-085's
   * factor-65 warm-up), and attributed from the core's own `r.user.userId` (D-124). The
   * attribution is what makes a misroute loud rather than silent: the core states who
   * sent, and the runtime checks it against who was meant to.
   */
  const sendOut = (
    msg: CapturedMessage,
    text: string,
    opts: { quote: boolean },
  ): Promise<readonly unknown[]> => sendViaRuntime(bot.sendGroupText, msg, text, opts);

  // Late-bound: the engine that remembers deletions is built below (CCB-S6-024, part C).
  let answersDeleted: (msg: CapturedMessage) => boolean = () => false;
  const sendAndArchive = (
    msg: CapturedMessage,
    text: string,
    opts: { quote: boolean } & BotReplyMeta,
  ): Promise<SentRef | null> => {
    // The engine checks this itself before it calls here. This is for the two callers
    // that are not the engine, the slash consent handler and the approval conversation,
    // so no path can answer, or quote, a message that is gone. What the message DID is
    // not undone: a consent it recorded stands, only the words are not sent.
    if (answersDeleted(msg)) {
      log.info(
        `Reply withheld: the message it answers in group ${String(msg.groupId)} was deleted before it left.`,
      );
      return Promise.resolve(null);
    }
    return withBotCapture(placeholderFor, (t, o: { quote: boolean }) => sendOut(msg, t, o))(text, opts);
  };

  /**
   * One bot answers a command that names nobody (CCB-S5-027, D-182).
   *
   * Read through the runtime's ownership index on every message rather than decided at
   * boot: a bot that joins or leaves a group changes the answer, and the index is rebuilt
   * per profile as that happens.
   */
  const answersCommands = (groupId: number): boolean =>
    deps.host.runtime.ownership.answersCommands(groupId);

  /**
   * Reading the Book out loud (CCB-S4-047).
   *
   * Everything a recital needs that is not the database, gathered once. `send` is read
   * through the port rather than captured, so a recital started before the core is ready
   * declines instead of throwing, and `reserve` is the engine's own limiter so a reading
   * and an ordinary reply draw on one budget rather than two.
   */
  const recitalDeps = (): Omit<RecitalDeps, 'db'> => ({
    // THIS bot's laws, which is the whole point of a per-bot rulebook: a bot that has
    // reworded a law must read out the wording it was actually given.
    rules: () => currentPromptRules(botProfileId),
    recital: () => interaction.get(botProfileId).recital,
    assetRoot: cfg.assetRoot,
    // Both go through the ENGINE rather than being rebuilt here. It already owns the one
    // identity builder, the one clock and the one rate limiter, and a second copy of any
    // of them is a fact she would state inconsistently or a budget she would overspend.
    renderRule: (rule) => engine.renderRuleForMember(rule),
    renderableValues: () => engine.renderableValues(),
    transition: (beat, _index, lang) => engine.reciteTransition(beat.title, lang),
    send: recitalSendPort,
    reserve: (groupId, memberId) => engine.allowRecital(groupId, memberId),
    answersAsReply: () => interaction.get(botProfileId).replyMode === 'quote',
    schedule: async (groupId, lang, beatIndex, delayMs) => {
      await enqueueJob(getPool(), RECITAL_JOB, {
        idempotencyKey: `recital:${String(groupId)}:${lang}:${String(beatIndex)}`,
        lane: 'interactive',
        runAt: new Date(Date.now() + delayMs),
        payload: { groupId, lang, beatIndex },
      });
    },
  });

  const outsideModel = outsideModelFor(getPool(), botProfileId, {
    members: async (groupId) =>
      (await deps.host.runtime.listMembers(bot.simplexUserId, groupId)).flatMap((m) =>
        [m.memberProfile.displayName, m.localDisplayName, m.memberProfile.fullName].filter((n) => n !== ''),
      ),
    announce: async (groupId) => (await termsAnnouncer()?.before(botProfileId, groupId)) ?? 'nothing',
  });
  const engine = new InteractionEngine({
    db: getPool(),
    // Whose engine this is (CCB-S5-001). Everything per bot below reads it, and the
    // moderation counters are written against it.
    botProfileId,
    // For the Diagnostics page, so a near miss says which bot ignored it (CCB-S5-006).
    botName: bot.config.displayName,
    // THIS bot's settings (CCB-S5-006). The wake word, the nickname list, the retorts, the
    // persona and the guards are per bot; reading the shared record here is what made two
    // bots answer to one name.
    settings: () => interaction.get(botProfileId),
    // Her clock, read live: when her day and every mood end (CCB-S6-070).
    timeZone: () => herTimeZone(interaction.get(botProfileId)),
    personalize: personalizeAiReply,
    // Reading the Book out loud (CCB-S4-047). Returns false when a recital cannot start,
    // and the engine then gives the brief answer rather than going quiet.
    recite: (msg, lang) => startRecital({ ...recitalDeps(), db: getPool() }, msg, lang),
    // THIS bot's character and dials (CCB-S4-029, per bot since CCB-S5-001). Read live,
    // so an operator moving a slider expects the next reply to sound different, not the
    // next restart.
    personality: () => currentBotPersonality(botProfileId),
    // THIS bot's laws (CCB-S4-039): the shared registry with this bot's deviations
    // applied. Read live like the dials above, and needed in every mode rather than only
    // the dialled ones: the whole system prompt is assembled from the registry.
    rules: () => currentPromptRules(botProfileId),
    // The model that is actually running (CCB-S4-042). A given fact like the clock, so
    // she stops naming the one her history was written against.
    replyModel: currentReplyModel,
    outside: () => (thinksOutside() ? outsideModel : null),
    // Who is here now, and as what (CCB-S6-070). Read from the core, which is where a role is kept.
    room: async (groupId) =>
      (await deps.host.runtime.listMembers(bot.simplexUserId, groupId))
        .filter((m) => IS_HERE.has(String(m.memberStatus)))
        .map((m) => ({ memberId: m.memberId, name: m.memberProfile.displayName || m.localDisplayName, role: String(m.memberRole), since: m.createdAt })),
    react: async (msg, reaction) => {
      if (deps.host.runtime.state !== 'ready') return false;
      await deps.host.runtime.reactInGroup(bot.simplexUserId, msg.groupId, msg.itemId, reaction);
      return true;
    },
    // THIS bot's two ladders (CCB-S4-032). Verbal escalation is live; enforcement
    // computes and records only. The engine has no capability to act on a computed
    // sanction: `send` is its one outbound, which is the no-act guarantee in structural
    // form.
    moderationRules: () => currentModerationRules(botProfileId),
    // ── ARMED (CCB-S4-035, D-139) ────────────────────────────────────────
    //
    // The capability, handed over only while a core is actually running. Two things
    // still have to be true before anything happens to anybody: the operator has set
    // the mode to enforce on the Rules page, and the resolved rung is not `none`. This
    // supplies the means; the ladder supplies the decision; the model supplies neither.
    //
    // `enforcementAvailable()` is re-read on every call rather than captured, so a bot
    // that stops leaves the engine observing instead of throwing into a member's reply.
    enforcementPort: () => (enforcementAvailable() ? liveEnforcementPort : null),
    // A mute without this is a mute nobody lifts. Booked on the durable queue, so it
    // survives the restart that a timer would not.
    scheduleUnmute: (sanctionId, at) => enqueueModerationExpiry(getPool(), sanctionId, at),
    // ── WHAT THIS BOT CAN BE ASKED FOR (CCB-S5-021, D-175) ───────────────
    //
    // The core intents plus the intents of the plugins enabled for THIS bot. Read live,
    // like the dials and the laws above, so a capability switched off for one bot in the
    // console leaves its vocabulary on the next message.
    //
    // It replaced a process-wide catalog. Plugin state lived under one `plugins` settings
    // key with one writer, so enabling web search enabled it for every hosted bot, and the
    // operator's Rick could google whether he wanted it to or not.
    capabilities: () => plugins.capabilitiesFor(botProfileId),
    // One bot answers `/search` and `/help` in a group (CCB-S5-027, D-182). The same
    // predicate the consent handler above uses, so the two cannot disagree about which
    // bot is speaking for a group.
    answersGroupCommands: answersCommands,
    // Handed over only while the plugin is enabled FOR THIS BOT; when it is off, PRICE is
    // not in this bot's catalog either, so this is belt and braces. A getter rather than a
    // spread since CCB-S5-021: decided once at boot, it would have disagreed with the
    // catalog for the whole life of the process after any console toggle.
    prices: () => (plugins.isEnabledFor(botProfileId, CRYPTO_PRICES_ID) ? prices : null),
    // Web search (CCB-S4-037), on exactly the same terms and for exactly the same
    // reason: off means LOOKUP is absent from this bot's catalog, and this is the second
    // line of defence rather than the first. The service holds no chat client, so
    // the only thing that can come back through here is text.
    webSearch: () => (plugins.isEnabledFor(botProfileId, WEB_SEARCH_ID) ? webSearch : null),
    // The music library (CCB-S5-044), same terms again: off means MUSIC is not
    // in this bot's catalog, and this getter is the second line of defence.
    music: () =>
      plugins.isEnabledFor(botProfileId, MUSIC_ID)
        ? musicOpsFor(cfg, interaction, plugins, botProfileId)
        : null,
    // Null when the knowledge base is off FOR THIS BOT. For a plugin that contributes no
    // intent this IS the absent-capability property: nothing is embedded, nothing is
    // searched, and no passage reaches the model. Read live, so a console toggle takes
    // effect on the next message.
    knowledge: () =>
      plugins.isEnabledFor(botProfileId, KNOWLEDGE_BASE_ID) && deps.knowledge
        ? deps.knowledge
        : null,
    priceSettings: () => plugins.getCryptoPrices(),
    // Presentation is the engine's decision (CCB-S3-003); this is only the
    // transport. Both this and the slash-command path go through the same send,
    // so the two can never disagree about quoting again — and both archive
    // what they send (CCB-S3-007).
    send: sendAndArchive,
    // One post, wished for in other words than the fixed ones (CCB-S6-078).
    takePostBack: async (msg) => {
      if (!answersCommands(msg.groupId) || !(await approval.takeOneBack(msg))) return false;
      approvalItems.add(`${msg.groupId}:${msg.itemId}`);
      return true;
    },
    askAboutPost: async (msg) => {
      if (!answersCommands(msg.groupId) || !(await approval.askAbout(msg))) return false;
      approvalItems.add(`${msg.groupId}:${msg.itemId}`);
      return true;
    },
  });
  answersDeleted = (msg) => engine.answersDeleted(msg);
  hooks.onCommand = consentCommandsFor(engine, interaction, { send: sendAndArchive, answersCommands });

  const runtimePolicy = new RuntimePolicyService(getPool());
  hooks.onInteraction = async (msg) => {
    let allowed = false;
    const handled = await runtimePolicy.handleInteraction(msg, async () => {
      allowed = true;
      // One bot speaks for a group, as with the consent commands.
      if (answersCommands(msg.groupId) && (await approval.handleGroup(msg))) {
        approvalItems.add(`${msg.groupId}:${msg.itemId}`);
        return true;
      }
      return pulse.handling(msg.groupId, () => engine.handle(msg));
    });
    // Where she answers nobody, /publish and /unpublish still work and both ask something.
    return handled || (!allowed && (await engine.answerToHerQuestion(msg)));
  };
  // CCB-S3-009: the message is already archived by now; this records what kind
  // of instruction it was, which is what the category switches act on.
  hooks.onInstruction = async (msg, category) => {
    const approvalTalk = approvalItems.delete(`${msg.groupId}:${msg.itemId}`);
    await setMemberCategory(
      getPool(),
      msg.groupId,
      msg.itemId,
      // A serious message stays what it is, whatever else was done about it (CCB-S6-068, D-357).
      category ?? (approvalTalk ? 'consent' : engine.isPrivate(msg) ? 'private' : engine.lastHandledCategory()),
    );
  };
  hooks.isAddressed = (msg) => engine.isExplicitAddress(msg);

  // Approval before publication (CCB-S6-023): the conversation about one post, in a direct
  // chat where one can be had and in the group where it cannot.
  const approvalTransport = makeApprovalTransport({
    chat: deps.host.chat,
    runScheduled: bot.runScheduled,
    slug: bot.config.slug,
  });
  const approval = new ApprovalChat({
    db: getPool(),
    botProfileId,
    lang: () => interaction.get(botProfileId).defaultLanguage,
    legalPages: () => interaction.get(botProfileId).legalPages,
    timeZone: () => herTimeZone(interaction.get(botProfileId)),
    addressed: (msg) => msg.quotedFromBot || engine.isExplicitAddress(msg),
    afterHerName: (msg) => engine.afterHerName(msg),
    hint: (msg) => engine.hintToReply(msg),
    sayInGroup: async (msg, text, asks) => {
      const s = interaction.get(botProfileId);
      const out = formatOutbound(text, {
        mode: s.replyMode,
        prefixTemplate: s.namePrefix.enabled
          ? (s.namePrefix.templates[s.defaultLanguage] ?? s.namePrefix.templates['en'] ?? null)
          : null,
        displayName: msg.senderDisplayName,
        allowQuote: true,
      });
      const sent = await sendAndArchive(msg, out.text, {
        quote: out.quote,
        category: 'consent',
        lang: s.defaultLanguage,
        mentions: out.prefixName
          ? [{ displayName: out.prefixName, memberId: msg.senderMemberId }]
          : [],
      });
      engine.noteSent(msg, sent, out.text, s.defaultLanguage, asks === true ? { kind: 'approval' } : null);
      return sent;
    },
    transport: approvalTransport,
  });
  void approval.load().catch((err: unknown) => {
    status.error(
      `Open publication conversations could not be read: ${err instanceof Error ? err.message : String(err)}`,
    );
  });
  noticeChannels.set(botProfileId, {
    transport: approvalTransport,
    sendGroup: (groupId, text) => bot.sendGroupText(groupId, text),
  });
  bot.events.on('newChatItems', async ({ chatItems }) => {
    for (const item of chatItems) {
      const direct = parseDirectText(item);
      if (direct) await approval.handleDirect(direct);
    }
  });
  // Items the approval conversation took, so they are filed as consent talk.
  const approvalItems = new Set<string>();
  // Nor is a message said to her public before she has understood what it is about (CCB-S6-068).
  hooks.mayBeConsent = (msg) => engine.mayBeConsent(msg) || approval.mayBeConsent(msg) || engine.mayBeSerious(msg) || engine.mayBeAWish(msg);
  hooks.isPrivate = (msg) => engine.isPrivate(msg);
  hooks.onPrivate = (msg) => keepPrivate(getPool(), { groupId: msg.groupId, itemId: msg.itemId, sharedId: msg.sharedMsgId });
  // A deleted message is not answered (CCB-S6-024, part C). The engine is told FIRST and
  // synchronously, before the archive is touched: a reply being composed checks this at
  // the moment it would leave, and the archive write takes a database round trip.
  const persistDeleted = hooks.onDeleted;
  hooks.onDeleted = async (groupId, itemIds) => {
    engine.noteDeleted(groupId, itemIds);
    await persistDeleted?.(groupId, itemIds);
  };
  // Somebody who publishes and was never asked about their picture is told so once, privately, after
  // their next public post (CCB-S6-056). Not waited for: the archive does not stand still for it.
  const persistMessage = hooks.onMessage;
  hooks.onMessage = async (msg) => {
    await persistMessage(msg);
    void (async () => {
      const s = interaction.get(botProfileId);
      // It says to write to her, so only where she hears it.
      if (!s.naturalAddressing) return;
      const here = await runtimePolicy.resolve({ simplexGroupId: msg.groupId, simplexMemberId: msg.senderMemberId, itemId: msg.itemId });
      if (!here.interactionAllowed) return;
      await hintAboutPicture(getPool(), msg, pictureHintText(s.wakeWord, s.defaultLanguage, s.legalPages), privately);
    })().catch((err: unknown) => {
      status.error(`The private notice about a member's picture failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  };
  const privately: PrivateSend = async (route, to) =>
    (await attemptPrivate(botProfileId, route, { ...to, memberContactId: to.contactId })).ok;
  // A reaction that does not count is said so once, privately (CCB-S6-014).
  const countReaction = hooks.onReaction;
  hooks.onReaction = async (reaction) => {
    await countReaction?.(reaction);
    const s = interaction.get(botProfileId);
    await hintAboutReactions(
      getPool(),
      reaction,
      reactionHintText(s.wakeWord, s.defaultLanguage),
      privately,
    );
  };

  // Receiving is attached NOW, before readiness, deliberately. A message that
  // arrives while the core is still subscribing is a real member's message and must
  // be captured; it is only SENDING that waits (D-085).
  //
  // On THIS bot's own event source, which is what keeps one bot's messages out of
  // another bot's engine. `GROUP_NAME` scoping is deliberately not applied per bot:
  // it is one deployment-wide name from the environment and would scope every bot to
  // one bot's group. A bot captures the groups it is in.
  //
  // `shouldCapture` is the room rule (CCB-S5-033, D-190): with two bots in one room exactly
  // one RECORD writes the archive. Passed as a live predicate rather than a value, because
  // the conflict it exists for appeared when a bot JOINED a room at runtime and nobody
  // touched a setting - a value read here would have been correct at boot and wrong an hour
  // later. A bot whose capability is off captures nothing anywhere; the index answers that
  // too, so this is one question rather than two.
  // WHY THE PER-MESSAGE READ IS SAFE COLD. `statesFor` FAILS CLOSED on a cache miss, and on
  // this path that would not delay a message but DROP it: `shouldCapture` would answer false,
  // `persist` would return false, and nothing would say so. The caller already awaits
  // `plugins.refreshFor(id)` immediately before building this graph (see the boot loop), so
  // the cache is warm before capture is listening. The per-message read stays because a
  // console toggle must take effect without a restart; it just never runs cold.

  registerCapture({ chat: bot.events, fileReceiver: bot.fileReceiver }, cfg, hooks, {
    shouldCapture: (groupId) =>
      deps.plugins.isEnabledFor(botProfileId, CAPTURE_ID) && shouldCapture(botProfileId, groupId),
  });

  // The channel bridge's intake (CCB-S5-032), on the same per-bot event source
  // and for the same isolation reason. Capture and the bridge route by item
  // DIRECTION (groupRcv with a member vs channelRcv with nobody), so no item
  // can enter both; parse.ts states the decision. Media receives through THIS
  // bot's FileReceiver into the bridge's own tree.
  registerBridgeIntake({ chat: bot.events, fileReceiver: bot.fileReceiver }, botProfileId, () =>
    makeBridgeDeps(
      deps.interaction,
      deps.plugins,
      bridgeMediaStore(bot.fileReceiver, cfg.bridgeMediaRoot),
      cfg.bridgeMediaRoot,
      cfg.mediaRoot,
    ),
  );

  // Onboarding steps two and three (CCB-S4-023, CCB-S4-025), on this bot's own stream
  // and filed against this bot. The listener used to look the bot up per event through
  // `selected_for_runtime`, which was right while one bot ran and would now file every
  // bot's contact requests against the primary.
  registerContactRequestListener(bot.events, getPool(), () => Promise.resolve(botProfileId));
  registerGroupInvitationListener(bot.events, getPool(), () => Promise.resolve(botProfileId));

  return { bot, engine, recitalDeps };
}

/**
 * Starts the capture worker. Failures are reported to the runtime status (so
 * the admin dashboard shows them) instead of killing the whole process — the
 * operator needs the console most when the bot is unhappy.
 */
async function startCaptureWorker(
  cfg: Config,
  settings: SettingsService,
  interaction: InteractionService,
  plugins: PluginService,
): Promise<RuntimeHost | null> {
  try {
    // CCB-S5-001: EVERY enabled bot is hosted. CCB-S4-021 hosted exactly one, for
    // isolation, and half two is this. The pre-runtime `bot.run` path and its
    // `BOT_RUNTIME_HOSTING` rollback lever are gone, as D-125 said they would be when
    // this arrived: that path cannot host a second profile, so keeping it would have been
    // a switch that silently reduced the deployment to one bot.
    await settleNameMarks(getPool()).catch((err: unknown) => {
      status.error(`Names on emptied messages could not be turned into fingerprints: ${err instanceof Error ? err.message : String(err)}`);
    });
    await moveOriginals(getPool(), { bridge: cfg.bridgeMediaRoot, music: cfg.musicRoot });
    const host = await startRuntimeHost(cfg, getPool(), {
      getFileTimeoutMs: () => settings.fileTimeoutMs,
    });
    // The admin console's onboarding actions need the running runtime (CCB-S4-022).
    // Registered rather than passed in, because the console is deliberately started
    // BEFORE the bot so it can show a failure when the bot fails to start, so there is
    // no runtime to hand it at the moment its views are built.
    setRuntimeAdminHandle(host);

    // ── THE CORE-ERASURE PATH (CCB-S3-027, rebound CCB-S5-001) ──────────────
    //
    // `apiDeleteChatItems` takes no user id and the core scopes its DELETE by `user_id`,
    // so issued as the wrong bot it erases nothing and raises nothing. The port resolves
    // the owning bot from the chat id and refuses when it cannot, so the queue retries
    // rather than recording an erasure that did not happen.
    setCoreDeletePort({
      eraseAsOwner: (chatType, chatId, itemId) =>
        host.runtime.deleteChatItems(chatType, chatId, [itemId]),
    });
    setCoreTidyPort({
      look: (groupId, items) => host.runtime.lookAtItems(groupId, items),
      erase: (groupId, itemIds) => host.runtime.eraseItems(groupId, itemIds),
      limitPrivateChats: (seconds) => host.runtime.limitPrivateChats(seconds),
    });
    // The capability that arming needs (CCB-S4-035). Registered beside the delete port
    // and cleared beside it on shutdown, so "can the bot act" is one fact with one
    // lifetime rather than two that can disagree.
    setEnforcementHandle({
      runForGroup: (groupId, label, fn) => host.runtime.runForGroup(groupId, label, fn),
      chat: host.chat,
    });

    // The recital's own transport (CCB-S4-047). Group-id based, because beats two onward
    // are sent by a queue job long after the triggering message object has gone, and
    // owner-resolved for the same reason the erasure path is.
    setRecitalSendPort(
      sdkRecitalPort({
        sendGroupText: (groupId, text, inReplyTo) => host.runtime.sendGroupTextAsOwner(groupId, text, inReplyTo),
        sendGroupComposedAsOwner: (groupId, composed) =>
          host.runtime.sendGroupComposedAsOwner(groupId, composed),
      }),
    );

    // The new terms, said once in each group (CCB-S6-071). Not before the core is ready.
    setTermsAnnouncer(
      new TermsAnnouncer({
        db: getPool(),
        transaction: withTransaction,
        port: sdkTermsPort({
          ready: (id) => host.runtime.state === 'ready' && host.bots.some((b) => b.config.botProfileId === id),
          sendGroupText: async (id, groupId, text) => {
            const bot = host.bots.find((b) => b.config.botProfileId === id);
            if (!bot) throw new Error('That bot is not running.');
            return bot.sendGroupText(groupId, text);
          },
          readGroupItems: (groupId, count) => host.runtime.readGroupItemsAsOwner(groupId, count),
        }),
        legalPages: (id) => interaction.get(id).legalPages,
        claudeAnswers: thinksOutside,
      }),
    );

    // Who carries a name of the list "Public names", and that they are told before it holds (CCB-S6-074).
    setPublicNameKeeper(
      new PublicNameKeeper(getPool(), {
        rooms: async () => {
          if (host.runtime.state !== 'ready') throw new Error('The chat core is not ready yet.');
          const rooms = [];
          for (const bot of host.bots) {
            for (const g of await host.runtime.listGroups(bot.simplexUserId)) {
              if (!membershipIsCurrent(g.membership?.memberStatus)) continue;
              const members = (await host.runtime.listMembers(bot.simplexUserId, g.groupId)).filter((m) => IS_HERE.has(String(m.memberStatus)));
              rooms.push({
                botProfileId: bot.config.botProfileId, groupId: g.groupId, groupName: g.groupProfile.displayName || g.localDisplayName,
                members: members.map((m) => ({ memberId: m.memberId, groupMemberId: m.groupMemberId, contactId: m.memberContactId, name: m.memberProfile.displayName || m.localDisplayName })),
              });
            }
          }
          return rooms;
        },
        tell: ({ botProfileId, groupId, member, text }) =>
          sendPrivately({ groupId, groupMemberId: member.groupMemberId, contactId: member.contactId, text }, async (route, to) =>
            (await attemptPrivate(botProfileId, route, { ...to, memberContactId: to.contactId })).ok),
        // Whoever moderates a group can write to each of its members in their thread with the admins.
        mayTell: async (botProfileId, groupId) => {
          const bot = host.bots.find((b) => b.config.botProfileId === botProfileId);
          if (!bot) return false;
          const g = (await host.runtime.listGroups(bot.simplexUserId)).find((x) => x.groupId === groupId);
          return ['owner', 'admin', 'moderator'].includes(String(g?.membership?.memberRole)) && String(g?.fullGroupPreferences?.support?.enable) !== 'off';
        },
        lang: (id) => interaction.get(id).defaultLanguage,
      }),
    );

    // The bridge's transport and its queue-job deps (CCB-S5-032), beside the
    // recital port and for the same reasons: group-id based, owner-resolved.
    // The job deps carry NO media store - the tick and propagation never fetch
    // bytes, only the per-bot intake does.
    setBridgeSendPort(sdkBridgePort(host.runtime));
    // The media root DOES ride on the job deps (CCB-S5-064): the tick never fetches
    // bytes, but its once-a-day retention pass deletes them, and a sweep with no root
    // would be a switch that silently does nothing.
    setBridgeJobDeps(() => makeBridgeDeps(interaction, plugins, null, cfg.bridgeMediaRoot, cfg.mediaRoot));
    setMusicSendPort(sdkMusicPort(host.runtime));
    setMusicJobDeps(() => makeMusicDeps(cfg, interaction, plugins));
    // D-224: the outbound-file watcher's read, through the scheduler like
    // every command. The parse is defensive: the SDK types apiGetChat as any.
    setFileWatchDeps(() => ({
      db: getPool(),
      now: () => new Date(),
      check: async (_botProfileId: number, groupId: number, itemId: number) => {
        const raw: unknown = await host.runtime.readGroupItemsAsOwner(groupId, 100);
        const chat = (raw ?? {}) as { chatItems?: unknown[]; chat?: { chatItems?: unknown[] } };
        const items = chat.chatItems ?? chat.chat?.chatItems ?? [];
        for (const entry of items) {
          const ci = (entry ?? {}) as {
            chatItem?: { meta?: { itemId?: number }; file?: { fileStatus?: { type?: string } } };
            meta?: { itemId?: number };
            file?: { fileStatus?: { type?: string } };
          };
          const inner = ci.chatItem ?? ci;
          if (inner.meta?.itemId !== itemId) continue;
          const tag = inner.file?.fileStatus?.type;
          switch (tag) {
            case 'sndStored': return 'stored';
            case 'sndTransfer': return 'transfer';
            case 'sndComplete': return 'complete';
            case 'sndCancelled': return 'cancelled';
            case 'sndError': return 'error';
            case 'sndWarning': return 'transfer';
            default: return 'missing';
          }
        }
        return 'missing';
      },
    }));

    // Deployment-wide services, built once. Every setting is read live, so a chain
    // reorder or a new API key takes effect on the next question without a restart.
    const prices = new CryptoPriceService({
      db: getPool(),
      settings: () => plugins.getCryptoPrices(),
    });
    const webSearch = new WebSearchService({
      settings: () => plugins.getWebSearch(),
      // THE RELEVANCE FLOOR (CCB-S5-028, D-183). The same embedder the knowledge base uses,
      // on its own SHORT timeout: this runs between a member's question and her answer, so
      // the ingest job's two-minute ceiling would be a bot that stopped talking. Measured
      // cost is ~120 ms warm and ~800 ms cold for a batch this size.
      // Since CCB-S6-057 the service names the limit of each try itself.
      embed: new Embedder({ config: embeddingConfig() }),
    });
    // ── WHAT SHE WAS GIVEN TO READ (CCB-S5-022, D-176) ────────────────────
    //
    // Deployment-wide, like the market data and the search provider, and for the same
    // reason: the store, its index and the embedding model are one of each. What is PER BOT
    // is which documents a bot was granted, and that is a filter inside the query rather
    // than a second store.
    //
    // Registered process-wide as well, because the ingest QUEUE JOB has only a document id
    // and the console is built before the bot starts.
    const knowledge = new KnowledgeService({
      db: getPool(),
      // A question has a member waiting behind it; a document that is read in does not.
      embedder: new Embedder({ config: embeddingConfig(), questionTimeoutMs: 9_000 }),
      settings: () => plugins.getKnowledge(),
      // A REAL transaction on a dedicated client. `db` above is the pool, where BEGIN and
      // COMMIT issued as separate queries land on different connections and protect nothing.
      transaction: withTransaction,
    });
    setKnowledgeService(knowledge);
    // Registered so the Web Search page can show its counters and its last failure without
    // anybody reading the journal (CCB-S4-042).
    setWebSearchService(webSearch);

    // Each bot's character, laws and ladders read in BEFORE its engine can be asked for
    // them. Without this the first message to a freshly booted bot races the load and is
    // answered with the shared laws and no ladders, which is a correct-but-wrong first
    // reply that nothing would ever explain.
    noticeChannels.clear();
    const graphs: BotGraph[] = [];
    for (const bot of host.bots) {
      const id = bot.config.botProfileId;
      await Promise.all([
        warmBotPersonality(id),
        warmPromptRules(id),
        warmModerationRules(id),
        // Its wake word, nicknames, retorts, persona and guards (CCB-S5-006). Without this
        // the first message to a freshly booted bot races the read and is answered against
        // the SHARED wake word, which is the defect wearing a timing hat.
        interaction.refreshFor(id),
        // Its CAPABILITIES (CCB-S5-021), for the same reason and with a sharper cost: an
        // unwarmed bot falls back to the deployment's plugin states, so the first message
        // to a bot that must not search could reach a search. The window is one query and
        // this closes it.
        plugins.refreshFor(id),
      ]);
      graphs.push(
        buildBotGraph(bot, { cfg, interaction, plugins, prices, webSearch, knowledge, host }),
      );

      // ── WHAT THIS BOT WILL ACTUALLY WAKE ON (CCB-S5-018) ─────────────────
      //
      // Stated at boot, per bot, because "he does not answer to his name" was reported
      // repeatedly and there was no way to tell from outside WHICH name the running engine
      // had. The wake word travels through a settings row, a per-bot override, a cache and
      // a refresh, and a failure at any of those reads identically from the group: silence.
      //
      // Read back through the same `interaction.get(id)` the engine's `settings` getter
      // uses, not from the database, so this line is the value the reply path will see
      // rather than the value it ought to see. A line that agreed with the row and
      // disagreed with the engine would be worse than none.
      const effective = interaction.get(id);
      log.info('bot: hosted and listening', {
        bot: bot.config.displayName,
        simplexUserId: bot.simplexUserId,
        wakeWord: effective.wakeWord,
        nicknames: effective.nicknames.words.length,
        addressingMode: effective.addressing.mode,
      });

      // ── AND THE CAPABILITIES ON A LINE THAT NAMES ITS OWN BOT ─────────────
      //
      // What this bot can be asked for (CCB-S5-021): capability travels through a settings
      // key, a per-bot override, a cache and a refresh, and a failure at any of them reads
      // from the group as her not understanding the question.
      //
      // IT USED TO BE A FIELD IN THE OBJECT ABOVE, AND THAT IS WHY IT IS NOT NOW (D-248).
      // Two bots boot thirteen milliseconds apart, the pretty-printed object puts `bot:`
      // six lines above `plugins:`, and the shared-wake-word WARN naming the FIRST bot
      // sits between the two blocks. So the nearest bot name above the second bot's
      // capability line is the first bot's name, and the operator read Rick Sanchez's
      // "capture:off channel-bridge:off music:off" as Cinderella's - twice, weeks apart,
      // reporting both times that the console and the runtime disagreed. They never did:
      // the database, the page and the runtime all say every plugin is on for Cinderella.
      //
      // Nothing was wrong except that a surface could not be read on its own, which is the
      // D-205 family: a surface is a claim about state, and a claim nobody can attribute is
      // not one they can check. One line, self-identifying, greppable.
      log.info(
        `Bot "${bot.config.displayName}" can be asked for: ` +
          plugins
            .list(id)
            .map((p) => `${p.id}:${p.enabled ? 'on' : 'off'}${p.inherited ? '' : '(own)'}`)
            .join(' '),
      );
      if (effective.wakeWord === interaction.get().wakeWord && host.bots.length > 1) {
        // Not necessarily wrong: a bot may legitimately be on the shared value. It is
        // worth saying out loud with more than one bot, because two bots on one wake word
        // is the CCB-S5-006 defect and it is invisible from the group.
        log.warn(
          `Bot "${bot.config.displayName}" answers to the SHARED wake word ` +
            `"${effective.wakeWord}". If it should have its own, set it on the Addressing ` +
            `page; two bots on one wake word both answer the same sentence.`,
        );
      }
    }

    // The recital job holds a group id and nothing else, so it finds the engine of the bot
    // that owns that group. Null while the ownership index is still empty, which the
    // handler retries rather than treating as a dead beat.
    setRecitalJobDeps((groupId) => {
      const owner = host.runtime.ownerOf(groupId);
      if (owner === undefined) return null;
      return graphs.find((g) => g.bot.simplexUserId === owner)?.recitalDeps() ?? null;
    });

    await reportGroups(host, cfg);

    const ia = interaction.get();
    // The wake words are PER BOT (CCB-S5-006), so one name in this line would be a lie the
    // moment a second bot is hosted, and it is the exact lie this briefing fixes. Each bot
    // is named with the word it actually answers to.
    const wakeWords = host.bots
      .map((b) => `${b.config.displayName}="${interaction.get(b.config.botProfileId).wakeWord}"`)
      .join(', ');
    log.info(
      `Interaction layer: wake words ${wakeWords}, natural addressing ` +
        `${ia.naturalAddressing ? 'on' : 'off'}, ` +
        // The DEPLOYMENT-WIDE plugin states, said so, because each bot's own are on its
        // own line above and a bare "plugins [...]" here would read as the whole answer -
        // which is exactly what it was before CCB-S5-021 and exactly what was wrong.
        `plugins (deployment-wide) [${plugins
          .list()
          .map((p) => `${p.id}:${p.enabled ? 'on' : 'off'}`)
          .join(' ')}], ` +
        `reply mode "${ia.replyMode}"${ia.replyMode === 'mention' && !ia.namePrefix.enabled ? ' (name prefix off)' : ''}, ` +
        `resolver "${activeResolverName()}", ` +
        `${String(host.bots.length)} bot(s) hosted.`,
    );

    await runBootSelfChecks(cfg, plugins, prices);

    // Push the avatar to group members: the core only sends the member-profile
    // update (XInfo, incl. avatar) when the bot next sends a GROUP message. This
    // sends one minimal message per distinct avatar (marker-gated — no spam).
    //
    // It is the one send the boot sequence makes, so it is the one thing that has to wait
    // for readiness. Detached rather than awaited: the queue, the sweeper and the shutdown
    // handler must not sit behind a core that is still subscribing, and readiness is
    // bounded by the state machine's ceiling anyway.
    void host
      .whenReady()
      .then(async () => {
        log.info('Bots are live: the core has settled and replies are being sent.', {
          readyReason: host.runtime.readyReason,
          eventsRouted: host.runtime.counters.eventsRouted,
          eventsUnknownProfile: host.runtime.counters.eventsUnknownProfile,
        });
        // The subscribe-before-capture-registers window (see RoutedEventSource):
        // narrow, real, and countable rather than assumed empty. Per bot now, because
        // each has its own source.
        for (const bot of host.bots) {
          for (const [tag, n] of bot.events.unhandled) {
            log.warn('Events arrived before anything subscribed to them', {
              tag,
              count: n,
              bot: bot.config.displayName,
            });
            if (tag === 'newChatItems') {
              status.error(
                `${n} incoming message event(s) for ${bot.config.displayName} arrived before ` +
                  `capture was listening and were not archived. They were sent between the core ` +
                  `starting and the bot finishing its boot; check the group for messages around ` +
                  `the restart.`,
              );
            }
          }
        }

        // Which bot owns which group. Read once the core has settled, because
        // `apiListGroups` before subscription can report a partial membership, and the
        // erasure path would then refuse a group it will shortly know about.
        await host.runtime.refreshOwnership();
        reportCoTenancy(host);
        // Which bot captures which room, from the member sets (CCB-S5-033). After
        // `refreshOwnership` for the same reason it is: the core must have settled, or a
        // partial membership would make two bots look like one room's only capturer in turn.
        await refreshRooms(host, plugins);
        // Recorded once the rooms are known, and watched from here on: a join by LINK
        // updated nothing before this, which is why nobody saw one happen.
        await reconcileMemberships(host, 'observed');
        watchMemberships(host, plugins, interaction);

        // Per bot, and only CURRENT memberships (CCB-S5-034, D-192). This read
        // `ownership.all().map(g => g.localDisplayName)`: every bot's groups flattened into
        // one string with nobody named, counting memberships that had ENDED as though they
        // were current, and set once here so a runtime join could not appear until a
        // restart. `refreshRooms` re-states it on every membership change.
        status.botRunning(botSummaries(host));

        for (const bot of host.bots) {
          // ── NOT WRAPPED IN runScheduled (CCB-S5-015, D-167) ─────────────
          //
          // It was, and that was a deadlock. `flushAvatarToGroups` calls `sendToGroup`,
          // which schedules; scheduling from inside a critical section waits for the
          // section that is waiting for it, so every flush blocked for the full 60 s
          // command timeout, logged that its message had not gone out, and then sent it
          // anyway the moment the tail unblocked. Per bot, serialized by this loop.
          //
          // The wrapper was never needed: every SDK call inside already goes through the
          // scheduler as this bot. That was written here as "apiListGroups takes the user id
          // explicitly", which was the false rule CCB-S5-018 corrected (D-171): naming a user
          // id does not exempt a command, it makes the core REFUSE it when the active user
          // differs. The listing is a scheduled port now. The scheduler refuses re-entry
          // outright, so the wrapper cannot silently come back either.
          await flushAvatarToGroups(getPool(), {
            user: bot.user,
            displayName: bot.config.displayName,
            sendToGroup: (groupId, text) => bot.sendGroupText(groupId, text),
            listGroups: () => host.runtime.listGroups(bot.simplexUserId),
          });
        }
      })
      .catch((err: unknown) => {
        log.warn(
          `Post-readiness boot work skipped or failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });

    return host;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    status.botFailed(message);
    status.error(`Capture worker failed to start: ${message}`);
    log.error(`Capture worker failed to start: ${message}`);
    return null;
  }
}

/**
 * Two hosted bots sitting in one SimpleX group (CCB-S5-001).
 *
 * ── WHY THIS IS REPORTED AND NOT SILENTLY TOLERATED ──────────────────────────
 *
 * Every bot captures the groups it is in. Two bots in ONE group therefore capture the
 * same message twice, under two different core group ids (the ids differ because each
 * profile holds its own `groups` row), so the archive gets two rows for one thing a
 * member said and derives consent for both. That is not a duplicate-key error the
 * database would catch - `UNIQUE (group_id, group_msg_id)` permits both - it is two
 * archive entries for one utterance, and D-083 records that canonicalising them is
 * separate work that does not exist yet.
 *
 * So it is named, loudly, rather than discovered from a public archive that shows every
 * message twice. It is not REFUSED, because refusing would mean one of the operator's
 * bots silently going deaf in a group he deliberately put it in, and because the
 * condition is recoverable by removing one of them.
 */
function reportCoTenancy(host: RuntimeHost): void {
  const shared = host.runtime.ownership.sharedGroups();
  for (const group of shared) {
    const names = group.members
      .map((m) => {
        const bot = host.bots.find((b) => b.simplexUserId === m.simplexUserId);
        return bot?.config.displayName ?? `user ${String(m.simplexUserId)}`;
      })
      .join(' and ');
    log.error('Two hosted bots are in the same group', {
      group: group.members[0]?.localDisplayName,
      bots: names,
    });
    // WHAT IS AND IS NOT HANDLED, in the operator's own words (CCB-S5-027). Since D-182 the
    // commands that name nobody are answered by exactly one of them, so `/search` no longer
    // comes back twice and a consent decision has one actor. The DOUBLE ARCHIVING is
    // untouched and is still the reason this is an error rather than a note: canonicalising
    // the two rows is separate work that does not exist (D-083). Saying "every message twice
    // and two consent writes" after fixing half of it would be the stale-copy failure this
    // repository keeps recording.
    const elected = group.members
      .slice()
      .sort((a, b) => a.simplexUserId - b.simplexUserId)[0];
    const electedName =
      host.bots.find((b) => b.simplexUserId === elected?.simplexUserId)?.config.displayName ??
      `user ${String(elected?.simplexUserId ?? 0)}`;
    status.error(
      `${names} are both in the group "${group.members[0]?.localDisplayName ?? 'unknown'}". ` +
        `Every message there is archived TWICE, once per bot, and consent derived for both ` +
        `copies; nothing merges them. Commands that name no bot (/search, /help, /publish, ` +
        `/unpublish, /republish) are answered by ${electedName} alone, so they are not doubled. Remove ` +
        `one of them from that group. A bot per group is the supported arrangement; two bots ` +
        `in one group is not.`,
    );
  }
  const unknown = host.runtime.ownership.unidentifiedGroups();
  if (unknown.length > 0) {
    // ── THIS LINE IS NO LONGER THE ANSWER (CCB-S5-033, D-190) ───────────────
    //
    // It looked straight at the case this briefing exists for and reported it as an
    // unchecked case rather than a fault: `sharedGroupKey` consults `groupKeys.publicGroupId`
    // and `viaGroupLinkUri`, both of which the core leaves null for a bot ADDED to a group,
    // so the four groups it named were the four where co-tenancy was real and invisible.
    //
    // The room index answers the same question from the MEMBER SETS instead, which is
    // measurable rather than absent, and reports a real conflict through `status.error`.
    // Kept at debug because a null shared key is still true and still worth being able to
    // see; it is no longer the only thing said about these groups.
    log.debug('Some groups carry no shared identity; the room index decides them by membership', {
      groups: unknown.map((g) => g.localDisplayName).join(', '),
    });
  }
}

/**
 * Which bot captures which room, evaluated at boot (CCB-S5-033, D-190).
 *
 * At boot and on membership change, NOT only when a setting is saved. The operator did not
 * create the conflict that prompted this: a second bot joined a room that already had one,
 * and the conflict appeared with nobody touching a form. A rule that is only evaluated on
 * save is a rule that cannot see the way this actually happens.
 */
async function reconcileMemberships(host: RuntimeHost, how: MembershipHow): Promise<void> {
  const db = getPool();
  for (const bot of host.bots) {
    try {
      const groups = await host.runtime.listGroups(bot.simplexUserId);
      for (const g of groups) {
        // FAILS CLOSED (D-201): the history recorded `joined` for a channel the bot
        // had never joined, because `unknown` was absent from a deny-list.
        if (!membershipIsCurrent(g.membership?.memberStatus)) continue;
        if (await membershipIsRecorded(db, bot.config.botProfileId, g.groupId)) continue;
        await recordMembershipChange(db, {
          botProfileId: bot.config.botProfileId,
          simplexUserId: bot.simplexUserId,
          groupId: g.groupId,
          groupName: g.localDisplayName,
          change: 'joined',
          how,
          channel: isChannelRecord(g),
        });
        log.info('membership: a bot is in a room that was not recorded', {
          bot: bot.config.displayName,
          group: g.localDisplayName,
          groupId: g.groupId,
          how,
        });
      }
    } catch (err) {
      // Loud, not swallowed: an unrecorded membership is exactly the blindness this fixes.
      log.error('membership: could not reconcile a bot\'s rooms', {
        bot: bot.config.displayName,
        error: describeChatError(err),
      });
    }
  }
}

/**
 * Watch for membership changing while the process runs.
 *
 * `userJoinedGroup` fires on this bot's own stream, and the existing handler only stamps a
 * row an invitation created - so a LINK join updated nothing and said nothing. Reconciling
 * from the core's own list rather than from the event payload means a join by any route is
 * recorded, and the room index is rebuilt so the new membership takes effect on the next
 * message rather than at the next restart.
 */
function watchMemberships(host: RuntimeHost, plugins: PluginService, interaction: InteractionService): void {
  // Console actions that end a membership refresh through this too (D-201).
  setRoomRefresher(() => refreshRooms(host, plugins));
  setGroupSizeSource(host.runtime);

  // ── SHE GREETS WHOEVER ARRIVES (CCB-S5-041, D-206) ────────────────────────
  //
  // Wired here rather than in `host.ts` because greeting needs the archive database and the
  // plugin states, and `host.ts` deliberately knows about neither. Settings are resolved per
  // arrival, not captured now: the operator edits the greeting between joins.
  watchArrivals(
    host.bots.map((b) => ({
      botProfileId: b.config.botProfileId,
      on: (event: string, handler: (ev: never) => void) => {
        (b.events as unknown as { on: (e: string, h: (ev: never) => void) => void }).on(
          event,
          handler,
        );
      },
    })),
    {
      db: getPool(),
      settingsFor: (botProfileId) =>
        resolveWelcomeSettings(
          getPool(),
          plugins.getStates(),
          botProfileId,
          talkLine(interaction.get(botProfileId).goesOn, interaction.get(botProfileId).defaultLanguage),
        ),
    },
  );
  for (const bot of host.bots) {
    bot.events.on('userJoinedGroup', () => {
      void (async () => {
        await reconcileMemberships(host, 'observed');
        await refreshRooms(host, plugins);
      })();
    });
    // A new picture or name of a group or a channel (CCB-S6-043).
    bot.events.on('groupUpdated', ({ toGroup }) => {
      void noteListedSources(getPool(), bot.config.botProfileId, [toGroup]);
    });
  }
}

/** How each hosted bot reaches members and the operator for approval notices. */
const noticeChannels = new Map<number, NoticeChannel>();

/** Decisions and new requests go out every few seconds; a failure is tried again. */
function startApprovalNotices(interaction: InteractionService): void {
  let running = false;
  const tick = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await runNotices({
        db: getPool(),
        channel: (id) => noticeChannels.get(id ?? -1) ?? [...noticeChannels.values()][0],
        saveTarget: (target) => setSetting(getPool(), NOTIFY_SETTING, target),
        legalPages: () => interaction.get().legalPages,
      });
      await termsAnnouncer()?.run();
      await publicNameKeeper()?.run();
    } catch (err) {
      status.error(
        `Publication notices failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      running = false;
    }
  };
  setInterval(() => void tick(), 15_000).unref();
}

/** Asks a model again that did not answer, and tells the operator (CCB-S6-057). */
async function watchTheModel(localAi: LocalAiConfig, plugins: PluginService, claude: ClaudeThinker): Promise<void> {
  const embedder = new Embedder({ config: embeddingConfig() });
  await startModelWatch({
    chosen: () => ({ ...aiRuntimeSnapshot().inUse, baseUrl: localAi.baseUrl }),
    outside: (model) => (isClaudeModel(model) && claude.active() ? () => claude.oneWord(model) : null),
    small: {
      used: () =>
        [...noticeChannels.keys()].some(
          (id) => plugins.isEnabledFor(id, WEB_SEARCH_ID) || plugins.isEnabledFor(id, KNOWLEDGE_BASE_ID),
        ),
      ask: (texts, timeoutMs) => embedder.embedDocuments(texts, { own: true, timeoutMs }),
    },
    tell: (text) =>
      writeToOperator(
        {
          db: getPool(),
          channel: (id) => noticeChannels.get(id ?? -1),
          saveTarget: (target) => setSetting(getPool(), NOTIFY_SETTING, target),
        },
        text,
      ),
    stored: {
      read: async () => readTold(await getSetting(getPool(), OUTAGE_SETTING)),
      write: (told) => setSetting(getPool(), OUTAGE_SETTING, told),
    },
  });
}

/** Each hosted bot's rooms, for the dashboard. Derived from the live room index. */
function botSummaries(host: RuntimeHost): ReturnType<typeof botGroupSummaries> {
  return botGroupSummaries(
    host.bots.map((b) => ({
      botProfileId: b.config.botProfileId,
      displayName: b.config.displayName,
    })),
  );
}

async function refreshRooms(host: RuntimeHost, plugins: PluginService): Promise<void> {
  await refreshCaptureRooms(
    {
      bots: host.bots.map((b) => ({
        botProfileId: b.config.botProfileId,
        simplexUserId: b.simplexUserId,
        displayName: b.config.displayName,
      })),
      listGroups: async (simplexUserId) => {
        const groups = await host.runtime.listGroups(simplexUserId);
        const bot = host.bots.find((b) => b.simplexUserId === simplexUserId);
        if (bot) {
          await noteListedSources(getPool(), bot.config.botProfileId, groups);
          try {
            await noteJoinedChannels(getPool(), bot.config.botProfileId, groups);
          } catch (err) {
            // The room index must not wait for it. "Read the list again" does the same by hand.
            status.error(`The list of channels could not be brought up to date: ${describeChatError(err)}`);
          }
        }
        return groups;
      },
      listMembers: (simplexUserId, groupId) => host.runtime.listMembers(simplexUserId, groupId),
    },
    (botProfileId) => plugins.isEnabledFor(botProfileId, CAPTURE_ID),
    await listCaptureAssignments(getPool()),
  );
  // LIVE, not a boot snapshot (CCB-S5-034): this runs on every membership change, so a room
  // joined or left at runtime is on the dashboard without a restart.
  status.groupsChanged(botSummaries(host));
}

/**
 * The boot self-checks that are about the DEPLOYMENT rather than about any one bot.
 *
 * Lifted out of the capture worker unchanged when it became per bot (CCB-S5-001): media
 * encryption, published derivatives, pinned assets and provider keys are all
 * deployment-wide, and running them once per bot would report the same fault N times.
 */
async function runBootSelfChecks(
  cfg: Config,
  plugins: PluginService,
  prices: CryptoPriceService,
): Promise<void> {
  // Media encryption at rest (CCB-S3-012 §2). Three states, and they must not
  // look alike: OFF is a choice and is merely stated; ON is confirmed; and
  // "encrypted media exists but this key cannot read it" is a FAULT that has to
  // be loud, because the alternative is discovering a rotated MEDIA_SECRET from
  // a stream full of broken images weeks later.
  try {
    const enc = describeMediaEncryption();
    if (!enc.configured) {
      log.info(
        'Media encryption at rest is OFF (MEDIA_SECRET is unset). Originals are stored as-is.',
      );
    } else {
      const sample = await sampleEncryptedOriginal(getPool(), cfg.mediaRoot);
      if (sample.checked > 0 && !sample.readable) {
        status.error(
          'Media encryption is configured but the stored originals cannot be decrypted with the ' +
            'current MEDIA_SECRET. Every encrypted original is unreadable until the correct key ' +
            'is restored. Do NOT re-encrypt or backfill: that would destroy them.',
        );
        log.error('Media at rest: MEDIA_SECRET does not decrypt the existing originals.');
      } else {
        log.info(`Media encryption at rest is ON (${enc.algo}).`);
      }
    }
  } catch (err) {
    status.error(
      `Media encryption is misconfigured: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // A published image whose derivative is missing is INVISIBLE, not broken-
  // looking (CCB-S3-011 Addendum A). Checked and healed at boot so an empty
  // stream is never the first sign of a fault.
  try {
    const media = await checkPublishedMedia(getPool(), cfg.mediaRoot);
    if (media.withheld > 0) {
      log.warn(`Media: ${media.withheld} published file(s) are withheld because they cannot be cleaned.`);
    }
    if (media.checked > 0) {
      log.warn(
        `Media: ${media.checked} file(s) had no cleaned copy — ` +
          `${media.healed} made, ${media.broken} failed.`,
      );
      if (media.broken > 0) {
        status.error(
          `${media.broken} file(s) cannot be served: no cleaned copy could ` +
            `be produced. Check that the service user can write to MEDIA_ROOT/derived.`,
        );
      }
    }
  } catch (err) {
    // A boot self-check that itself fails must not be silent (CCB-S3-023): the
    // operator loses the check's protection and would never know.
    const emsg = err instanceof Error ? err.message : String(err);
    log.warn(`Media: could not check published derivatives (${emsg}).`);
    status.error(
      `Boot self-check failed: could not verify published media derivatives (${emsg}).`,
    );
  }

  // A pin that no enabled provider can serve fails SILENTLY and forever
  // (CCB-S3-008 §2), which is strictly worse than having no pin, so it is
  // checked at boot and named in the log rather than waiting for a member to
  // ask and get "the markets are out of earshot".
  try {
    const pins = await prices.checkPins();
    const broken = pins.filter((p) => !p.ok);
    if (broken.length > 0) {
      const names = broken.map((p) => p.symbol).join(', ');
      log.warn(
        `Price: ${broken.length} of ${pins.length} pinned asset(s) cannot be served by any ` +
          `enabled provider — ${names}. They will fail every lookup until the chain, a key, ` +
          `or the pin is corrected.`,
      );
      status.error(
        `${broken.length} pinned asset(s) have no enabled provider that can serve them: ${names}.`,
      );
    } else {
      log.info(`Price: all ${pins.length} pinned asset(s) have an enabled provider.`);
    }
  } catch (err) {
    const emsg = err instanceof Error ? err.message : String(err);
    log.warn(`Price: could not check the pinned assets (${emsg}).`);
    status.error(`Boot self-check failed: could not verify pinned assets (${emsg}).`);
  }

  // Configured-but-unreachable credentials (CCB-S3-023). A stored provider key that
  // cannot be decrypted (e.g. after a SESSION_SECRET rotation) is worse than no key:
  // the provider silently self-disables, and the only symptom a member sees is "the
  // markets are out of earshot". Distinguish it from an EMPTY key (a choice) and
  // discover it HERE, at boot, not from a member. This generalises the pin self-check
  // to credentials; a future plugin with its own credentials should add the same.
  try {
    if (plugins.isEnabled(CRYPTO_PRICES_ID)) {
      const cp = plugins.getCryptoPrices();
      const dead = cp.chain.filter(
        (n) => cp.providers[n]?.enabled && providerKeyStatus(cp, n).undecryptable,
      );
      if (dead.length > 0) {
        log.warn(
          `Plugins: ${dead.length} stored provider key(s) cannot be decrypted: ${dead.join(', ')}.`,
        );
        status.error(
          `Provider API key(s) stored but UNDECRYPTABLE: ${dead.join(', ')} (was SESSION_SECRET rotated?). ` +
            `They cannot authenticate; re-enter or clear them under Abilities, on the page of the ability.`,
        );
      }
    }
  } catch (err) {
    log.warn(
      `Plugins: could not check provider key usability (${err instanceof Error ? err.message : String(err)}).`,
    );
  }
}

async function runApp(cfg: Config, localAi: LocalAiConfig): Promise<void> {
  await assertDbReady();
  const settings = await SettingsService.load(getPool(), cfg.logLevel);

  // Any file receipt that was in-flight when the process last stopped is gone —
  // flag those messages so the operator sees them (before the ~48h XFTP expiry).
  const interrupted = await markInterruptedMediaReceipts(getPool());
  if (interrupted > 0) {
    log.warn(`${interrupted} media receipt(s) were interrupted by a previous restart — flagged.`);
  }

  const security = await SecurityService.load(getPool());
  const archive = await ArchiveService.load(getPool());
  // Which linked videos play on other sites (CCB-S6-029). Asked by this server, for videos that
  // stand in a public stream; a visitor's browser asks nothing.
  setVideoAsk((id) => askYouTube(id));
  // The small stills of public videos are renewed once, one after the other (CCB-S6-055).
  startStillRenewal(getPool(), cfg.mediaRoot);
  const interaction = await InteractionService.load(getPool());
  const plugins = await PluginService.load(getPool());
  // Claude, where the operator connected her to it (CCB-S6-066). In a secure installation there is no way to it.
  const claude = await ClaudeThinker.load(getPool(), { secure: isSecureInstallation() });
  setClaude(claude);
  await AiRuntimeService.load(getPool(), localAi, { claude });
  // The personality dials (CCB-S4-029). Loaded before the console starts, because the
  // console's Personality page invalidates this cache on every save and a save that
  // arrived before the first load would invalidate nothing.
  setBotPersonalityService(await BotPersonalityService.load(getPool()));
  // The rule registry (CCB-S4-039). Loaded before the console starts, because the console's
  // Personality page previews the assembled prompt and would otherwise render before there
  // was anything to assemble it from.
  setPromptRuleService(await PromptRuleService.load(getPool()));
  // The moderation ladders (CCB-S4-032). Loaded before the console starts, for the same
  // reason as the personality: the Rules page invalidates this cache on every save, and
  // a save that arrived before the first load would invalidate nothing.
  setModerationService(await ModerationService.load(getPool()));

  // ── THE SAFETY NET UNDER THE MUTE TIMER (CCB-S4-035) ──────────────────────
  //
  // Every mute books its own expiry job the moment it applies, and that is the normal
  // path. This covers the window a crash can land in, between the sanction row committing
  // and the queue accepting the job: without it that member stays an observer forever, and
  // only the Active page's overdue flag would ever say so.
  //
  // Safe on every boot because `enqueueModerationExpiry` dedupes on its idempotency key
  // against live jobs, so a mute that already has one gets nothing new. Failure is logged
  // rather than fatal: a bot refusing to start because it could not re-queue an expiry
  // helps nobody who is currently muted.
  try {
    const overdue = await listOverdueSanctions(getPool(), new Date());
    if (overdue.length > 0) {
      await resweepOverdueMutes(
        getPool(),
        overdue.map((row) => row.id),
        (sanctionId) => enqueueModerationExpiry(getPool(), sanctionId, new Date()),
      );
    }
  } catch (error) {
    log.warn(
      `Moderation: the overdue-mute sweep did not run at boot (${
        error instanceof Error ? error.message : String(error)
      }).`,
    );
  }

  // One process (A2): the admin web server and the capture worker together.
  const adminCfg = loadAdminConfig();
  const adminServer = await startAdminServer({
    db: getPool(),
    adminCfg,
    mediaRoot: cfg.mediaRoot,
    settings,
    security,
    archive,
    interaction,
    plugins,
    cfg,
    registerViews: registerAdminViews,
  });

  const botHandle = await startCaptureWorker(cfg, settings, interaction, plugins);

  // The durable background-job worker (CCB-S3-022). Runs in this same process; a
  // failure to start is logged and surfaced but must not take the archive, the
  // admin console, or the bot down with it.
  try {
    await startQueue({ db: getPool() });
    // The bridge's cadence chain (CCB-S5-032). Safe on every boot: the seed's
    // minute-bucket idempotency key collapses into a live chain's own next link
    // rather than starting a second one; see queue/jobs/bridge.ts.
    await seedBridgeTick();
    await seedMusicTick();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    status.error(`Job queue failed to start: ${message}`);
    log.error(`Job queue failed to start: ${message}`);
  }

  // The backstop under deferred destruction (CCB-S3-013): lapses holds whose
  // expiry job never ran, and re-queues any deletion whose blocker is gone. Runs
  // once now, so a process that was down when a hold expired resolves it on the
  // way back up, then every quarter hour.
  try {
    startDestructionSweeper(getPool(), cfg.simplexFilesFolder);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    status.error(`Deferred-destruction sweeper failed to start: ${message}`);
    log.error(`Deferred-destruction sweeper failed to start: ${message}`);
  }

  // Retention (CCB-S5-054, D-240): the content of messages nobody agreed to keep stops
  // being kept. Ships OFF, so this arms a timer that reads the setting each night and does
  // nothing until the operator has seen the count and switched it on.
  //
  // NO BOOT RUN, unlike the destruction sweeper directly above, and the difference is the
  // point rather than an oversight. That one is a backstop under a member's own erasure
  // request, so a host that was down when a hold expired owes them a pass on the way up.
  // This one erases on a schedule the operator must be able to predict, and running at boot
  // would put that back on the restart clock. A missed night costs nothing: the bound is an
  // AGE, so tomorrow's pass takes what last night's would have.
  try {
    startRetentionSweeper(retentionRunner(getPool(), cfg.mediaRoot, withTransaction), undefined, () => enqueueCoreTidy(getPool(), 'night'));
    // A mood is over at midnight, and so is the row that says who asked for it, also where nobody writes (CCB-S6-070).
    setInterval(() => void endMoodsThatAreOver(getPool(), new Date()).catch((err: unknown) => log.warn(`Moods: those that are over could not be deleted (${err instanceof Error ? err.message : String(err)}).`)), 5 * 60_000).unref();
    startApprovalNotices(interaction);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    status.error(`Retention sweeper failed to start: ${message}`);
    log.error(`Retention sweeper failed to start: ${message}`);
  }
  try {
    await watchTheModel(localAi, plugins, claude);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    status.error(`The watch over her language model failed to start: ${message}`);
    log.error(`The watch over her language model failed to start: ${message}`);
  }

  log.info('CIND3R3LLA is capturing to PostgreSQL (consent-gated). Press Ctrl+C to stop.');

  await new Promise<void>((resolve) => {
    let shuttingDown = false;
    const shutdown = (signal: string): void => {
      if (shuttingDown) return;
      shuttingDown = true;
      log.info(`Received ${signal}, shutting down…`);
      void (async () => {
        await stopQueue().catch(() => undefined);
        await adminServer.close().catch(() => undefined);
        // Before the handle is closed, not after: `coreDeleteAvailable()` otherwise
        // keeps answering yes against a chat client that has been shut down, and the
        // erasure path would report a capability it no longer has (CCB-S3-023).
        setCoreDeletePort(null);
        setCoreTidyPort(null);
        setTermsAnnouncer(null);
        setPublicNameKeeper(null);
        setEnforcementHandle(null);
        setRuntimeAdminHandle(null);
        // Same reasoning as the delete port: the bridge must not go on
        // reporting a transport it no longer has.
        setBridgeSendPort(null);
        setBridgeJobDeps(null);
        setMusicSendPort(null);
        setMusicJobDeps(null);
        setFileWatchDeps(null);
        if (botHandle) await botHandle.close().catch(() => undefined);
        await closePool().catch(() => undefined);
        resolve();
      })();
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  });
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const localAi = loadLocalAiConfig();
  setLogLevel(cfg.logLevel);
  log.info('CIND3R3LLA booting…');

  if (process.argv.includes('--check')) {
    runConfigCheck(cfg, localAi);
    return;
  }

  await runApp(cfg, localAi);
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`Fatal: ${message}`);
    process.exit(1);
  });
