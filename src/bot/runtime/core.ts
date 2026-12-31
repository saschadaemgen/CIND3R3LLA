/**
 * The multi-profile runtime (briefing §6.1): one `ChatApi.init()`, one `startChat()`,
 * every enabled profile hosted simultaneously, no profile rotation.
 *
 * THE ONLY FILE IN `runtime/` THAT IMPORTS THE SDK. `scheduler.ts`, `router.ts`,
 * `state.ts`, `errors.ts` and `types.ts` are SDK-free so the harness can drive the
 * whole runtime with an in-process double.
 *
 * ── WHY bot.run() IS REIMPLEMENTED HERE RATHER THAN CALLED N TIMES ──────────
 *
 * Three reasons, each independently sufficient:
 *
 *   1. It calls `process.exit()` on three internal paths with no thrown error
 *      (`simplex-chat/src/bot.ts:93, 102, 177`). One bad profile would kill the whole
 *      process past every `try/catch` above it.
 *   2. Its user resolution is `apiGetActiveUser()` else create. It CANNOT select a
 *      named profile out of a populated database, which is the entire job here.
 *   3. It calls `startChat()` itself. N calls would be N cores, which is the opposite
 *      of the design.
 *
 * ── THE ONE THING THAT MUST NOT BE LOST IN THE REIMPLEMENTATION ─────────────
 *
 * `mkBotProfile` MUTATES the profile it is given: it forces `preferences.files`,
 * `calls`, `voice` and `commands`, and sets `peerType = Bot`. A bare
 * `apiCreateActiveUser(profile)` therefore creates a profile that is NOT marked as a
 * bot and DOES NOT ALLOW FILE TRANSFER, which silently breaks all media capture for
 * every profile so created, with nothing raised at creation time and no failure until
 * the first image arrives. {@link botProfileFor} reproduces it deliberately, and
 * `verify:multi-profile` cannot catch a regression here because it needs no SDK. This
 * comment is the guard.
 */

import { useInstalledCore } from '../native.js';
import type { api } from 'simplex-chat';
import { api as chatApi } from 'simplex-chat';
// `T` and `CC` are VALUE imports, not `import type`: FeatureAllowed, ChatPeerType and
// ChatType are runtime enums, and CC carries the command builders the two SDK
// workarounds below need.
import { T, CC } from '@simplex-chat/types';
import { log } from '../../log.js';
import { status } from '../../web/status.js';
import { ActiveUserScheduler } from './scheduler.js';
import { EventRouter, type ProfileHandler } from './router.js';
import { RuntimeStateMachine, type TransitionDetail } from './state.js';
import { emptyBenignCounts, type BenignCounts } from './errors.js';
import {
  botProfileFor,
  resolveProfileSpecs,
  type RuntimeProfile,
  type RuntimeProfileSpec,
} from './profiles.js';

export { botProfileFor, type RuntimeProfile, type RuntimeProfileSpec };
import { GroupOwnership, UnknownGroupOwnerError, type OwnedGroup } from './ownership.js';
import { describeChatError, storeErrorOf } from './chat-error.js';
import type { SendVia } from '../../config.js';
import type { InCore } from '../core-delete.js';
import type { Outbox } from '../outbox.js';
import {
  emptyCounters,
  ROUTED_TAGS,
  type ActiveUserCore,
  type ReadyReason,
  type RoutableEvent,
  type RuntimeCounters,
  type RuntimeState,
} from './types.js';

/**
 * Event tags that mean "still subscribing". Feeding the quiet-period detector.
 *
 * NOT a complete list, and it cannot be: there is no per-profile subscription signal in
 * the SDK at all. `/_start` is hard-coded with no per-user variant and
 * `subscriptionStatus` is per-SERVER, carrying no user. These are the tags that arrive
 * in the settling burst; if the list is wrong the effect is bounded, because the
 * ceiling still declares readiness and logs that it did.
 */
const SUBSCRIPTION_EVENT_TAGS: ReadonlySet<string> = new Set([
  // Present in the 6.5.4 event union, and therefore the ones that actually feed the
  // detector. Checked against `CEvt.Tag` under CCB-S4-021 rather than assumed.
  'subscriptionStatus',
  'hostConnected',
  'contactConnected',
  // NOT present in 6.5.4. Left listed on purpose: they are the per-subscription
  // summaries other SimpleX versions emit, they cost nothing here, and removing them
  // would make a future SDK bump silently narrow the detector instead of widening it.
  // Stated so nobody reads this set as evidence that ten kinds of event are observed.
  'contactSubSummary',
  'memberSubSummary',
  'userContactSubSummary',
  'pendingSubSummary',
  'groupSubscribed',
  'rcvFileSubscribed',
  'sndFileSubscribed',
]);


/** The core's own version, for the panel's menu (CCB-S6-042). It never stops the boot. */
async function noteVersion(chat: { sendChatCmd(command: string): Promise<unknown> }): Promise<void> {
  try {
    const answer = (await chat.sendChatCmd('/version')) as { versionInfo?: { version?: unknown } };
    const version = answer.versionInfo?.version;
    if (typeof version === 'string') status.simplex.version = version;
  } catch (err) {
    // The panel then shows no version. Nothing else depends on it.
    log.warn('runtime: the core did not say its version', { error: describeChatError(err) });
  }
}

/**
 * Tells the core whether to send through a second SimpleX server (CCB-S6-028, D-293).
 *
 * The core does not keep this: every start begins with its own default, so it is said again each
 * time, before it connects to anything. What it holds is read first and ONE field changed, and
 * then read back, because "accepted" is not "in force". It never stops the boot: without it she
 * runs as she did before, and says so on the dashboard.
 */
export async function setSendVia(
  chat: { sendChatCmd(command: string): Promise<unknown> },
  want: SendVia,
): Promise<boolean> {
  const read = async (): Promise<Record<string, unknown>> => {
    const answer = (await chat.sendChatCmd('/network')) as { networkConfig?: unknown };
    if (typeof answer.networkConfig !== 'object' || answer.networkConfig === null) {
      throw new Error('the core did not say how it is set');
    }
    return answer.networkConfig as Record<string, unknown>;
  };
  try {
    const before = await read();
    if (before['smpProxyMode'] !== want) {
      await chat.sendChatCmd(`/_network ${JSON.stringify({ ...before, smpProxyMode: want })}`);
      const now = (await read())['smpProxyMode'];
      if (now !== want) throw new Error(`it stayed at "${String(now)}"`);
    }
    log.info('runtime: sending through a second SimpleX server', { mode: want, before: before['smpProxyMode'] });
    return true;
  } catch (err) {
    const detail = describeChatError(err);
    log.error('runtime: could not set how messages are sent', { want, error: detail });
    status.error(`SimpleX: sending through a second server could not be switched to "${want}": ${detail}`);
    return false;
  }
}

export interface RuntimeOptions {
  /** SimpleX database file prefix. Produces `<prefix>_chat.db` and `<prefix>_agent.db`. */
  dbPrefix: string;
  /** How messages leave (CCB-S6-028, D-293). Absent: as the core has it. */
  sendVia?: SendVia;
  encryptionKey?: string;
  /** Profiles to host. Normally the enabled rows of the bot registry. */
  profiles: readonly RuntimeProfileSpec[];
  /**
   * Profile to write when `adopt: 'activeUser'` has to CREATE one. Defaults to
   * {@link botProfileFor} of the spec's display name; the wiring passes one carrying
   * the avatar so a fresh profile is not created imageless.
   */
  profileFor?: (displayName: string) => T.Profile;
  /**
   * The handler for each hosted profile, bound BEFORE the core starts.
   *
   * Registering from outside after `start()` resolves leaves a window in which the
   * core is running and the profile has no handler, and every event in it is counted
   * and dropped. Passing the factory closes it.
   */
  handlerFor?: (profile: RuntimeProfile) => ProfileHandler | undefined;
  /** Where a file is copied before the core hears of it. Without one no file can be sent. */
  outbox?: Pick<Outbox, 'pack'>;
  /** Where a real failure is surfaced, beyond the log. */
  onError?: (message: string) => void;
  onTransition?: (from: RuntimeState, to: RuntimeState, detail: TransitionDetail) => void;
}

export class MultiProfileRuntime {
  private chatApiInstance: api.ChatApi | undefined;
  private readonly options: RuntimeOptions;

  readonly counters: RuntimeCounters = emptyCounters();
  readonly benign: BenignCounts = emptyBenignCounts();
  readonly router: EventRouter;
  readonly machine: RuntimeStateMachine;

  private schedulerInstance: ActiveUserScheduler | undefined;
  private hosted: RuntimeProfile[] = [];
  private readonly users = new Map<number, T.User>();

  /**
   * Which hosted bot owns which group (CCB-S5-001).
   *
   * Populated by {@link refreshOwnership}, which the host calls once the core is ready
   * and again whenever a membership event says the answer may have changed. Empty until
   * then, and an empty index makes {@link runForGroup} throw rather than guess.
   */
  readonly ownership = new GroupOwnership();

  /** Groups of profiles that are not hosted, and whose they are, as {@link lookAtItems} found them. */
  private readonly holderOf = new Map<number, number>();

  /** Settled when the machine reaches `ready`, or rejected when it stops first. */
  private readyResolve: (() => void) | undefined;
  private readyReject: ((err: Error) => void) | undefined;
  private readonly readyPromise: Promise<void>;
  private readySettled = false;

  constructor(options: RuntimeOptions) {
    this.options = options;
    this.router = new EventRouter({
      counters: this.counters,
      benign: this.benign,
      ...(options.onError ? { onError: options.onError } : {}),
    });
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    // Never an unhandled rejection: a runtime stopped before readiness rejects this
    // promise whether or not anyone is waiting on it yet.
    this.readyPromise.catch(() => undefined);
    this.machine = new RuntimeStateMachine({
      onTransition: (from, to, detail) => {
        this.settleReady(to);
        options.onTransition?.(from, to, detail);
      },
    });
  }

  get state(): RuntimeState {
    return this.machine.state;
  }

  get profiles(): readonly RuntimeProfile[] {
    return this.hosted;
  }

  /** The `T.User` the core reports for a hosted profile, as read at start. */
  user(simplexUserId: number): T.User | undefined {
    return this.users.get(simplexUserId);
  }

  /**
   * The chat handle, for commands this class does not wrap.
   *
   * ── READ THIS BEFORE USING IT ───────────────────────────────────────────────
   *
   * Every command that does NOT take an explicit `userId` executes as whichever
   * profile is currently active, so with more than one profile hosted, issuing one
   * here rather than through {@link scheduler} is the silent cross-profile execution
   * D-085 measured. It is exposed because the single-bot wiring (CCB-S4-021) needs the
   * handle for profile-independent commands (`/_files_folder`) and for the file receiver.
   *
   * It used to say "and for commands that take an explicit user id (`apiListGroups`)".
   * That was wrong and cost a working second bot: the core CHECKS the explicit id against
   * the active user and refuses on `differentActiveUser` (CCB-S5-018, D-171). A command
   * carrying a user id needs the scheduler as much as one that does not.
   *
   * When the second profile arrives, every call site reached through this accessor has
   * to be re-examined; the backlog says so rather than leaving it to be discovered.
   */
  get chat(): api.ChatApi {
    return this.requireChat();
  }

  /**
   * Resolves when the runtime is READY, not when `start()` returned.
   *
   * The difference is two orders of magnitude, not a nicety: `startChat()` returns in
   * ~42 ms and subscriptions continue for up to a minute behind it, and a send issued
   * into that window took 10 s to reach its first receiver against 153 ms on a settled
   * core (D-085). Anything that SENDS must await this. Anything that only listens must
   * not, or messages arriving during the warm-up would be missed.
   *
   * Rejects if the runtime stops before it ever became ready, so a caller waiting to
   * send during shutdown fails rather than hanging.
   */
  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  /** How readiness was reached: a quiet period, or the ceiling (a fault signal). */
  get readyReason(): ReadyReason | undefined {
    return this.machine.readyReason;
  }

  private settleReady(to: RuntimeState): void {
    if (this.readySettled) return;
    if (to === 'ready') {
      this.readySettled = true;
      this.readyResolve?.();
      return;
    }
    if (to === 'stopping' || to === 'offline') {
      this.readySettled = true;
      this.readyReject?.(
        new Error('Runtime: stopped before it ever reached ready; nothing was sent.'),
      );
    }
  }

  /**
   * The scheduler. Every active-user-dependent command must go through it.
   *
   * Raises before start rather than returning undefined: a caller that reached for the
   * scheduler too early would otherwise fall back to something, and the something would
   * be an unscheduled command.
   */
  get scheduler(): ActiveUserScheduler {
    if (this.schedulerInstance === undefined) {
      throw new Error('Runtime: the scheduler is not available until start() has run.');
    }
    return this.schedulerInstance;
  }

  /**
   * Boot the core and host every configured profile.
   *
   * Resolves when `startChat()` has returned, which is NOT readiness (§7). The state
   * machine moves to `ready` on its own, on a quiet period or the ceiling.
   */
  async start(): Promise<void> {
    this.machine.starting();

    const dbOpts: api.DbConfig = {
      type: 'sqlite',
      filePrefix: this.options.dbPrefix,
      ...(this.options.encryptionKey ? { encryptionKey: this.options.encryptionKey } : {}),
    };
    useInstalledCore();
    const chat = await chatApi.ChatApi.init(dbOpts);
    this.chatApiInstance = chat;

    // Everything past init is inside the guard. A throw here (a registry naming a
    // profile the core does not have, an ambiguous adoption) would otherwise leave an
    // OPEN SQLite database with no handle to close it, a machine stuck in `starting`,
    // and `whenReady()` pending forever, so a caller awaiting readiness would hang
    // rather than see the failure that already happened.
    try {
      const core: ActiveUserCore = {
        setActiveUser: async (userId: number): Promise<void> => {
          await chat.apiSetActiveUser(userId);
        },
      };
      this.schedulerInstance = new ActiveUserScheduler(core, {
        counters: this.counters,
        // A command that stops answering poisons every command behind it. It reaches the
        // admin as well as the log, because the symptom from outside is silence.
        onTimeout: (label, ms) => {
          status.error(
            `A SimpleX command ("${label}") did not answer within ${String(ms)} ms and was ` +
              `abandoned. Whether it reached the core is unknown. If this repeats, the core ` +
              `is not answering and the bot needs a restart.`,
          );
        },
        // A DIFFERENT FAULT, so a different line (CCB-S5-015). A timeout may be the
        // network; a re-entrant schedule is a defect in this repository that will recur on
        // every single boot until somebody changes the code. Saying "restart the bot" for
        // it, as the timeout line does, would send the operator to do the one thing that
        // cannot help.
        onReentry: (outer, inner) => {
          status.error(
            `A SimpleX command ("${inner}") was issued from inside another ("${outer}"), ` +
              `which the scheduler refuses because it would deadlock. Whatever that command ` +
              `was doing did not happen. This is a defect in the bot rather than a fault on ` +
              `the host, and restarting will not clear it.`,
          );
        },
      });

      // Enumerate BEFORE startChat, matching bot.run's ordering.
      await this.resolveProfiles(chat);

      // Bind each profile's handler BEFORE the core starts, not after `start()`
      // resolves. Events that arrive for a profile with no handler are counted as
      // `eventsUnknownProfile` and dropped (router.ts), and the window between
      // `startChat()` and a caller getting round to registering is real time: an
      // active-user round trip, possibly a profile write, a files-folder command.
      for (const profile of this.hosted) {
        const handler = this.options.handlerFor?.(profile);
        if (handler) this.router.register(profile.simplexUserId, handler);
      }

      this.subscribe(chat);

      if (this.options.sendVia !== undefined) await setSendVia(chat, this.options.sendVia);
      await noteVersion(chat);
      await chat.startChat();
    } catch (err) {
      await this.abandonStart();
      throw err;
    }

    // startChat() returning is NOT readiness. 42 ms with 200 profiles (D-085).
    this.machine.subscribing();
    log.info('runtime: startChat returned, subscribing', {
      profiles: this.hosted.length,
      note: 'not ready yet; readiness is a quiet period or the ceiling',
    });
  }

  /** Undo a failed start: close the core, settle the machine, settle `whenReady()`. */
  private async abandonStart(): Promise<void> {
    try {
      await this.chatApiInstance?.close();
    } catch (closeErr) {
      log.warn('runtime: could not close the core after a failed start', {
        error: closeErr instanceof Error ? closeErr.message : String(closeErr),
      });
    }
    this.chatApiInstance = undefined;
    this.schedulerInstance = undefined;
    this.machine.stopping();
    this.machine.offline();
  }

  /** Resolve the configured specs against the core, then host what came back. */
  private async resolveProfiles(chat: api.ChatApi): Promise<void> {
    const resolved = await resolveProfileSpecs(
      this.options.profiles,
      {
        listUsers: () => chat.apiListUsers(),
        getActiveUser: () => chat.apiGetActiveUser(),
        createUser: (profile) => chat.apiCreateActiveUser(profile),
      },
      this.options.profileFor ?? botProfileFor,
    );

    this.hosted = [];
    this.users.clear();
    for (const { user, configuredName, how } of resolved) {
      this.users.set(user.userId, user);
      this.hosted.push({ simplexUserId: user.userId, displayName: user.profile.displayName });
      log.info('runtime: hosting profile', {
        simplexUserId: user.userId,
        displayName: user.profile.displayName,
        configuredName,
        how,
      });
    }
  }

  /** Register exactly one subscriber per tag and fan out. */
  private subscribe(chat: api.ChatApi): void {
    for (const tag of ROUTED_TAGS) {
      chat.on(tag as never, (event: unknown) => {
        const routable = toRoutable(tag, event);
        if (SUBSCRIPTION_EVENT_TAGS.has(tag)) this.machine.noteSubscriptionEvent();
        if (tag === 'hostConnected' || tag === 'hostDisconnected') {
          // Message servers only: one for files comes and goes with each file.
          const { protocol, transportHost: host } = event as { protocol?: unknown; transportHost?: unknown };
          if (protocol === 'smp' && typeof host === 'string') status.simplex.servers.set(host, tag === 'hostConnected');
        }
        // The router never throws; a throw here would kill the shared event loop.
        void this.router.route(routable);
      });
    }
  }

  /**
   * Stop the core and CLOSE the database.
   *
   * Both, in that order, because `stopChat()` alone leaves the SQLite files open: the
   * SDK's own `close()` is what releases them, and a process that stops the chat but
   * never closes the store holds a single-writer database against the next boot.
   */
  async stop(): Promise<void> {
    this.machine.stopping();
    const chat = this.chatApiInstance;
    try {
      await chat?.stopChat();
    } finally {
      try {
        await chat?.close();
      } catch (err) {
        log.warn('runtime: could not close the core database', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      this.machine.offline();
      this.chatApiInstance = undefined;
      this.schedulerInstance = undefined;
    }
  }

  /**
   * Send text to a group as a specific profile, and return what the core said.
   *
   * ── WHY THIS BYPASSES apiSendTextMessage ────────────────────────────────
   *
   * Outgoing messages are archived from the command's RETURN VALUE, never from the
   * event stream (§6.6, §9.2): a history built from events alone recorded zero sends
   * while six profiles had demonstrably sent.
   *
   * But `apiSendMessages` returns `T.AChatItem[]` and DISCARDS the `user` the
   * underlying `newChatItems` response carries, and `AChatItem` has no user dimension.
   * So the typed helper's return value cannot say which profile sent. Attribution would
   * have to be inferred from the scheduler's ambient active profile, which makes the
   * archive's correctness depend on the scheduler's correctness.
   *
   * Issuing the raw command instead keeps `r.user.userId` on the response, so
   * attribution is SELF-EVIDENCING: the core states who sent, and {@link assertSentAs}
   * checks it against who was meant to. A silent misroute becomes a loud mismatch.
   */
  async sendGroupText(
    simplexUserId: number,
    groupId: number,
    text: string,
    /** Quote this chat item above the answer, exactly as `apiSendTextReply` does. */
    quotedItemId?: number,
  ): Promise<T.AChatItem[]> {
    const chat = this.requireChat();
    return await this.scheduler.run(simplexUserId, `sendGroupText:${groupId}`, async () => {
      // Composed exactly as `apiSendTextMessage` composes it, `mentions` included:
      // the SDK helper always sends that field, and this path exists to change WHO the
      // send is attributed to, not what the message looks like on the wire.
      const cmd = CC.APISendMessages.cmdString({
        sendRef: { chatType: T.ChatType.Group, chatId: groupId },
        liveMessage: false,
        signMessages: false,
        composedMessages: [
          {
            msgContent: { type: 'text', text },
            mentions: {},
            ...(quotedItemId === undefined ? {} : { quotedItemId }),
          },
        ],
      });
      const r = (await chat.sendChatCmd(cmd)) as { type: string; user?: T.User; chatItems?: T.AChatItem[] };
      if (r.type !== 'newChatItems' || r.chatItems === undefined) {
        throw new Error(`Runtime: send to group ${groupId} answered ${r.type}, not newChatItems.`);
      }
      assertSentAs(r.user?.userId, simplexUserId, `group ${groupId}`);
      return r.chatItems;
    });
  }

  /* ── Which bot owns which group (CCB-S5-001, D-155) ───────────────────────── */

  /**
   * List one profile's groups, as that profile.
   *
   * ── AN EXPLICIT USER ID IS NOT AN EXEMPTION (CCB-S5-018, D-171) ────────────
   *
   * This file used to say, in as many words, that `apiListGroups` "takes an EXPLICIT user
   * id, so it needs no scheduler: it is one of the few commands that cannot be misrouted".
   * That is exactly backwards, and production said so:
   *
   *     {"type":"error","errorType":{"type":"differentActiveUser",
   *      "commandUserId":2,"activeUserId":1}}
   *
   * The core does not USE the id in place of the active user; it CHECKS that the two agree
   * and refuses the command when they do not. So an explicit user id makes a command
   * refusable rather than unmisroutable, and every such command needs the scheduler exactly
   * as much as the ones that carry no id. The bot that happened to be active worked; every
   * other bot got an error nobody could read until `describeChatError` landed.
   *
   * One method, so the three call sites that had this wrong cannot drift apart again.
   */
  async listGroups(simplexUserId: number): Promise<T.GroupInfo[]> {
    const chat = this.requireChat();
    return await this.scheduler.run(simplexUserId, `listGroups:${String(simplexUserId)}`, () =>
      chat.apiListGroups(simplexUserId),
    );
  }

  /**
   * The members of one group, as the profile that holds it (CCB-S5-033, D-190).
   *
   * `apiListMembers` takes a groupId and NO user id, and group ids are per profile, so it
   * executes as whichever profile is active: exactly the command shape D-171 is about, and
   * scheduled for that reason. The SDK documents it as "Network usage: no" - a local read of
   * the core's SQLite - which is what makes reading every group's membership at boot
   * affordable.
   *
   * This is how a ROOM is identified: a member's wire id is scoped to the room, so two
   * records are the same room exactly when their member sets intersect. See `capture/rooms.ts`
   * for the measurement that settled it.
   */
  async listMembers(simplexUserId: number, groupId: number): Promise<T.GroupMember[]> {
    const chat = this.requireChat();
    return await this.scheduler.run(simplexUserId, `listMembers:${String(groupId)}`, () =>
      chat.apiListMembers(groupId),
    );
  }

  /**
   * Prepare a group or channel from a link, and return the id the core created for it
   * (CCB-S5-038, D-197).
   *
   * ── THE FIRST RAW COMMAND IN THIS REPOSITORY, AND WHY ────────────────────────
   *
   * The SDK does not wrap this. It wraps 52 methods and `APIPrepareGroup` is not among
   * them - at 6.5.4 or at 7.0.0, which is byte-identical in its `api.d.ts` and has the same
   * 52. The CORE has it, and this deployment is already running that core:
   *
   *     $ strings libsimplex.so | grep -E '^/_prepare|^/_connect group'
   *     /_prepare group
   *     /_connect group #
   *
   * So the command is issued as a string through `sendChatCmd`, which is a supported public
   * method. The seam is that raw commands live HERE, beside the typed ones, inside the
   * adapter and inside a scheduled critical section - never in a view, never in a plugin.
   *
   * ── AND THE ID IS READ, NEVER INFERRED ───────────────────────────────────────
   *
   * This is the load-bearing rule of the whole path. `/_connect group #<n>` acts on whatever
   * group `n` names, so an `n` from the wrong place joins the wrong room - and that is not
   * recoverable from the console. The id therefore comes from THIS command's own response
   * and from nowhere else: not from the connect PLAN, whose `ok` variant carries no group at
   * all, and not from `apiListGroups`, whose ordering is not a promise.
   *
   * If the response carries no group id, this THROWS rather than returning a guess. A
   * refusal costs the operator one message; a guess costs him a group.
   */
  async prepareGroupFromLink(
    simplexUserId: number,
    connLink: { connFullLink: string; connShortLink?: string },
    shortLinkData: unknown,
    direct: boolean,
  ): Promise<number> {
    const chat = this.requireChat();
    // ── THE SHAPE IS FOUR ARGUMENTS, MEASURED (CCB-S5-040, D-198) ────────────
    //
    // It was built as `/_prepare group <userId> <link>` and every live attempt answered
    // `{"type":"commandError","message":"Failed reading: empty"}` - the Haskell parser
    // running out of input. Ten argument orders were tried against a throwaway core and
    // all ten failed IDENTICALLY, which looked like proof the verb did not exist and was
    // proof of nothing: in attoparsec a failure anywhere in a branch backtracks to that
    // one generic message, so a wrong verb, a wrong arity and an unparseable link are
    // indistinguishable from the outside.
    //
    // What settled it was the PLAN, which carries both halves this command wants:
    //
    //   1. `CreatedConnLink` serialises as TWO space-separated tokens, the full link and
    //      the short link (`CreatedConnLink.cmdString`). Passing the single link the
    //      operator pasted is one token short, and that alone breaks every shape.
    //   2. The fourth argument is `GroupShortLinkData` as JSON - the group profile, its
    //      avatar and its preferences - which is exactly what `/_connect plan` returns in
    //      `groupSLinkData_`. It is not something this code can synthesise, which is why
    //      preparing is a second step after planning rather than a wrapper around a link.
    //
    // Both therefore come from the plan and from nowhere else. See D-198.
    const shortLink = connLink.connShortLink;
    if (shortLink === undefined || shortLink === '') {
      // A one-token link is the exact failure above. Refuse it by name rather than send a
      // command that can only come back as `Failed reading: empty`.
      throw new Error(
        'The core resolved that link without a short link, so it cannot be prepared. ' +
          'Nothing was joined.',
      );
    }
    if (shortLinkData === undefined || shortLinkData === null) {
      throw new Error(
        'The core planned that link without the channel data needed to prepare it, so ' +
          'there is nothing safe to join. Nothing was joined.',
      );
    }
    const dataJson = JSON.stringify(shortLinkData);
    // ── `direct` IS NOT OPTIONAL IN PRACTICE, BECAUSE ITS DEFAULT IS WRONG FOR US ──
    //
    // Read from the core's own parser (`Commands.hs`, `chatCommandP`):
    //
    //   "/_prepare group " *> (APIPrepareGroup
    //     <$> A.decimal <* A.space
    //     <*> connLinkP'
    //     <*> (" direct=" *> onOffP <|> pure True)   -- OPTIONAL, DEFAULTS TO TRUE
    //     <*> optional (" domain=" *> strP)
    //     <* A.space <*> jsonP)
    //
    // Omitting it means `direct = True`, which tells the core the link names an ORDINARY
    // DIRECT GROUP. A channel is `direct: false` and is served by RELAYS, so the omission
    // produced `use_relays = 0`, no `group_relays` rows, a receive queue that never touched
    // a broker, and a membership stuck at `unknown` forever. The command SUCCEEDED every
    // time: `newPreparedChat` then `startedConnectionToGroup`, and nothing ever arrived.
    // That is why this is not defaulted here - a default that is right for groups and wrong
    // for channels is exactly what caused it, and this file only ever prepares channels.
    //
    // The value comes from the PLAN's `groupSLinkInfo_.direct`, never from a constant: it
    // describes the link, and the link is the operator's.
    //
    // POSITION IS LOAD-BEARING. The flag sits BETWEEN the link and the JSON. It was tested
    // before the link and after the JSON, and both parse-fail with the same generic
    // `Failed reading: empty` as a wrong verb, which is how it survived four rounds.
    const command =
      `/_prepare group ${String(simplexUserId)} ` +
      `${connLink.connFullLink} ${shortLink} direct=${direct ? 'on' : 'off'} ${dataJson}`;
    // ── LOGGED AS A SHAPE, NOT AS A STRING ───────────────────────────────────
    //
    // The command embeds the operator's link twice AND the channel's base64 avatar; it
    // ran to 12 kB on the real channel. Logging it would put a room credential and a
    // picture in the log to answer a question about ARGUMENT ORDER, so what is recorded
    // is the shape and the sizes, which is what a rejected command needs to be diagnosed.
    log.info('runtime: preparing a group from a link', {
      simplexUserId,
      shape: '/_prepare group <userId> <connFullLink> <connShortLink> direct=<on|off> <groupShortLinkData>',
      direct,
      dataBytes: dataJson.length,
      commandBytes: command.length,
    });
    let response: unknown;
    try {
      response = await this.scheduler.run(
        simplexUserId,
        `prepareGroup:${String(simplexUserId)}`,
        () => chat.sendChatCmd(command),
      );
    } catch (err) {
      // The SHAPE goes into the error, never the command: see the logging note above. The
      // shape is what a `Failed reading` is actually about, and it is the half the operator
      // cannot see for himself.
      throw new Error(
        'The core rejected the prepare command (/_prepare group <userId> <connFullLink> ' +
          '<connShortLink> direct=<on|off> <groupShortLinkData>): ' +
          describeChatError(err),
        { cause: err },
      );
    }
    const groupId = preparedGroupIdOf(response);
    if (groupId === null) {
      throw new Error(
        `Preparing that link answered ${
          (response as { type?: unknown } | null)?.type === undefined
            ? 'nothing recognisable'
            : String((response as { type?: unknown }).type)
        } and carried no group id, so there is nothing safe to connect to. Nothing was joined.`,
      );
    }
    log.info('runtime: prepared a group from a link', { simplexUserId, groupId });
    return groupId;
  }

  /**
   * Complete a prepared group or channel (CCB-S5-038, D-197).
   *
   * `APIConnectPreparedGroup`, which is what the core asks for by name when `apiConnect` is
   * given a channel link: "channel links must be connected via APIConnectPreparedGroup".
   * It takes a group id and NO user id, exactly like `/_join #`, so it executes as whichever
   * profile is active and is scheduled for that reason (D-171).
   *
   * `groupId` must be one {@link prepareGroupFromLink} just returned. See its note.
   */
  async connectPreparedGroup(simplexUserId: number, groupId: number): Promise<void> {
    const chat = this.requireChat();
    const command = `/_connect group #${String(groupId)}`;
    log.info('runtime: connecting a prepared group', { simplexUserId, groupId, command });
    try {
      await this.scheduler.run(simplexUserId, `connectPrepared:${String(groupId)}`, async () => {
        await chat.sendChatCmd(command);
      });
    } catch (err) {
      throw new Error(
        `The core rejected the connect command "${command}": ${describeChatError(err)}`,
        { cause: err },
      );
    }
    log.info('runtime: connected a prepared group', { simplexUserId, groupId });
  }

  /**
   * Leave a group this bot is currently in (CCB-S5-034, D-192).
   *
   * `apiLeaveGroup` ANNOUNCES the departure: the other members see it, and the membership
   * becomes `left`. The record REMAINS afterwards, which is not a bug and is why
   * {@link deleteGroupRecord} exists as a separate operation - the core keeps a row for a
   * membership that is over, and clearing it is a different decision from leaving.
   *
   * Takes no user id, so it executes as whichever profile is active: scheduled, per D-171.
   */
  async leaveGroup(simplexUserId: number, groupId: number): Promise<void> {
    const chat = this.requireChat();
    await this.scheduler.run(simplexUserId, `leaveGroup:${String(groupId)}`, async () => {
      await chat.apiLeaveGroup(groupId);
    });
  }

  /**
   * Delete the local record of a group (CCB-S5-034, D-192).
   *
   * For a membership that has already ENDED. `apiDeleteGroup` does not exist in this SDK -
   * checked, not assumed - so this is `apiDeleteChat` with the group chat type.
   *
   * `notify: false` deliberately. The membership is over, so there is nobody to tell, and a
   * notifying delete on a chat the bot has already left is at best noise. The CALLER is
   * responsible for refusing this on a membership that is still current: deleting the record
   * while still a member would leave the bot in the group from every other member's view
   * with no local record of it, which is worse than the state being cleared.
   *
   * This does NOT touch the archive. `messages` lives in PostgreSQL keyed on the group id and
   * nothing here reaches it.
   */
  async deleteGroupRecord(simplexUserId: number, groupId: number): Promise<void> {
    const chat = this.requireChat();
    await this.scheduler.run(simplexUserId, `deleteGroupRecord:${String(groupId)}`, async () => {
      await chat.apiDeleteChat(T.ChatType.Group, groupId, { type: 'full', notify: false });
    });
  }

  /**
   * Rebuild the group index from what each hosted profile reports.
   *
   * Listed per profile rather than once, because there is no "all groups" command and each
   * profile only ever sees its own rows.
   *
   * One profile failing does not blank the others: `adopt` is per profile, and a failed
   * read leaves that profile's previous entries alone. Surfaced rather than swallowed,
   * because a stale index routes an erasure at the wrong bot.
   */
  async refreshOwnership(): Promise<void> {
    for (const profile of this.hosted) {
      try {
        const groups = await this.listGroups(profile.simplexUserId);
        this.ownership.adopt(
          profile.simplexUserId,
          groups.map((g) => ({
            groupId: g.groupId,
            localDisplayName: g.localDisplayName,
            sharedKey: sharedGroupKey(g),
          })),
        );
      } catch (err) {
        // THE ACTUAL ERROR, not the pointer to it (CCB-S5-018). This read `err.message`,
        // which for the SDK's `ChatAPIError` is the literal string "Chat command error
        // (see chatError property)" - an instruction to inspect a property, printed on a
        // dashboard that cannot inspect properties. (`ChatAPIError`, not `ChatCommandError`
        // as this said until D-188: that class carries `.response` and a descriptive
        // message. See `chat-error.ts`; the two are told apart by the message.)
        const message = describeChatError(err);
        log.error('runtime: could not list groups for a hosted profile', {
          simplexUserId: profile.simplexUserId,
          displayName: profile.displayName,
          error: message,
        });
        this.options.onError?.(
          `Could not read the groups of bot "${profile.displayName}", so commands aimed at ` +
            `its groups may not be routable: ${message}`,
        );
      }
    }
    log.debug('runtime: group ownership refreshed', {
      groups: this.ownership.size,
      profiles: this.hosted.length,
    });
  }

  /** The bot that owns a group, or undefined when the group is not hosted. */
  ownerOf(groupId: number): number | undefined {
    return this.ownership.owner(groupId);
  }

  /**
   * The bot that owns a DIRECT chat, reading the contact index in if it is empty.
   *
   * Lazy on purpose. `apiListContacts` loads every contact into one response (the SDK
   * says so in as many words), and a bot with a public contact address can accumulate
   * a great many; nothing books a direct-chat erasure today, so paying that on every
   * boot would be cost for a path with no caller. The first request for one pays it.
   */
  private async contactOwner(contactId: number): Promise<number | undefined> {
    const known = this.ownership.contactOwner(contactId);
    if (known !== undefined) return known;
    const chat = this.requireChat();
    for (const profile of this.hosted) {
      // ── THE SEVENTH CALL SITE (CCB-S5-018, D-171) ──────────────────────────
      //
      // This was bare. `apiListContacts` takes an EXPLICIT user id, and D-171 is that an
      // explicit id makes a command REFUSABLE rather than unmisroutable: the core checks
      // it against the active user and answers `differentActiveUser` when they differ.
      // Six sites had this wrong and were corrected; this one reads its id off
      // `this.hosted` in a LOOP, so with more than one bot hosted it could only ever have
      // succeeded for whichever profile happened to be active and refused for the rest.
      //
      // The failure is worse than a wrong answer. `contactOwner` returning undefined
      // makes `deleteChatItems` throw `UnknownGroupOwnerError`, so a consent erasure
      // against a DIRECT chat fails for every bot but one - and it is the erasure path,
      // where a silent partial is exactly what must not happen.
      //
      // Safe to schedule here: the sole caller (`deleteChatItems`) resolves the owner
      // BEFORE opening its own critical section, so this is not a nested schedule and
      // cannot trip the CCB-S5-015 re-entry guard.
      const contacts = await this.scheduler.run(
        profile.simplexUserId,
        `listContacts:${String(profile.simplexUserId)}`,
        () => chat.apiListContacts(profile.simplexUserId),
      );
      this.ownership.adoptContacts(
        profile.simplexUserId,
        contacts.map((c) => c.contactId),
      );
    }
    return this.ownership.contactOwner(contactId);
  }

  /**
   * Run a command as whichever bot owns `groupId`.
   *
   * The seam every group-addressed command that takes no explicit user id must go
   * through. Throws {@link UnknownGroupOwnerError} when the group belongs to no hosted
   * bot, because the alternative is issuing it as the active profile, which for the
   * erasure path means deleting zero rows and reporting success (see `ownership.ts`).
   */
  async runForGroup<R>(groupId: number, label: string, fn: () => Promise<R>): Promise<R> {
    const owner = this.ownership.owner(groupId);
    if (owner === undefined) throw new UnknownGroupOwnerError(groupId);
    return await this.scheduler.run(owner, `${label}:g${String(groupId)}`, fn);
  }

  /**
   * Erase chat items from the core's own database, as the bot that owns the chat.
   *
   * `apiDeleteChatItems` takes no user id and the core scopes the DELETE by `user_id`,
   * so issued as the wrong profile it removes nothing and raises nothing. For a DIRECT
   * chat there is no group index to consult, so the caller states the bot.
   */
  async deleteChatItems(
    chatType: T.ChatType,
    chatId: number,
    itemIds: readonly number[],
  ): Promise<void> {
    const chat = this.requireChat();
    const owner =
      chatType === T.ChatType.Direct
        ? await this.contactOwner(chatId)
        : this.ownership.owner(chatId);
    if (owner === undefined) throw new UnknownGroupOwnerError(chatId);
    await this.scheduler.run(owner, `deleteChatItems:${String(chatId)}`, async () => {
      await chat.apiDeleteChatItems(chatType, chatId, [...itemIds], T.CIDeleteMode.Internal);
    });
  }

  /**
   * What the core holds under these numbers in one group (CCB-S6-072). Each is one local read, so a
   * long list never keeps anything else from its turn.
   *
   * A group none of the hosted bots has may be one of a bot that no longer runs: its profile and
   * everything it heard are still in the core. So the core is asked as EVERY profile it knows, and a
   * message is gone only when each of them says so.
   */
  async lookAtItems(
    groupId: number,
    items: readonly { itemId: number; sharedMsgId: string }[],
  ): Promise<Map<number, InCore>> {
    const chat = this.requireChat();
    const out = new Map<number, InCore>();
    const owner = this.ownership.owner(groupId);
    const first = this.hosted[0]?.simplexUserId;
    if (owner === undefined && first === undefined) throw new UnknownGroupOwnerError(groupId);
    const ask =
      owner !== undefined
        ? [owner]
        : (await this.scheduler.run(first as number, 'listUsers', () => chat.apiListUsers())).map((u) => u.user.userId);
    for (const { itemId, sharedMsgId } of items) {
      const answers: InCore[] = [];
      for (const user of ask) {
        try {
          const info = await this.scheduler.run(user, `lookAtItem:g${String(groupId)}`, () =>
            chat.apiGetChatItemInfo(T.ChatType.Group, groupId, itemId),
          );
          answers.push(info.chatItem.chatItem.meta.itemSharedMsgId === sharedMsgId ? 'same' : 'other');
          this.holderOf.set(groupId, user);
        } catch (err) {
          const why = storeErrorOf(err);
          answers.push(why === 'chatItemNotFound' || why === 'groupNotFound' ? 'gone' : 'unknown');
        }
      }
      out.set(
        itemId,
        answers.find((a) => a === 'same' || a === 'other') ??
          (answers.length > 0 && answers.every((a) => a === 'gone') ? 'gone' : 'unknown'),
      );
    }
    return out;
  }

  /** Delete these in the core and nowhere else, and say which it took. */
  async eraseItems(groupId: number, itemIds: readonly number[]): Promise<Set<number>> {
    const chat = this.requireChat();
    const owner = this.ownership.owner(groupId) ?? this.holderOf.get(groupId);
    if (owner === undefined) throw new UnknownGroupOwnerError(groupId);
    const deletions = await this.scheduler.run(owner, `eraseItems:g${String(groupId)}`, () =>
      chat.apiDeleteChatItems(T.ChatType.Group, groupId, [...itemIds], T.CIDeleteMode.Internal),
    );
    return new Set(deletions.filter((d) => d.toChatItem === undefined).map((d) => d.deletedChatItem.chatItem.meta.itemId));
  }

  /**
   * The core's own limit for each private chat, and nothing else: no group and no channel.
   *
   * Taken off and set again, because that is when the core deletes what is older. Tried on a
   * throwaway core: saying the same limit twice deletes nothing, and neither does a new start.
   */
  async limitPrivateChats(seconds: number): Promise<{ set: number; failed: number }> {
    const chat = this.requireChat();
    const out = { set: 0, failed: 0 };
    for (const profile of this.hosted) {
      const user = profile.simplexUserId;
      const contacts = await this.scheduler.run(user, 'listContacts', () => chat.apiListContacts(user));
      for (const { contactId } of contacts) {
        try {
          for (const limit of seconds === 0 ? [0] : [0, seconds]) {
            const r = await this.scheduler.run(user, `limitPrivateChat:${String(contactId)}`, () =>
              chat.sendChatCmd(`/_ttl ${String(user)} @${String(contactId)} ${String(limit)}`),
            );
            if (r.type !== 'cmdOk') throw new Error(`answered ${r.type}`);
          }
          out.set += 1;
        } catch (err) {
          out.failed += 1;
          log.error('runtime: the limit of a private chat could not be set', { contactId, error: describeChatError(err) });
        }
      }
    }
    return out;
  }

  /**
   * Send one composed message (an image with its caption) as a given bot. The one door for files:
   * the core is given a copy and never the path of a file of hers (`bot/outbox.ts`).
   */
  async sendGroupComposed(
    simplexUserId: number,
    groupId: number,
    composed: T.ComposedMessage[],
  ): Promise<T.AChatItem[]> {
    const chat = this.requireChat();
    const { outbox } = this.options;
    if (outbox === undefined && composed.some((m) => m.fileSource !== undefined)) {
      throw new Error('Runtime: a file was to be sent and there is no folder for the copy the core is given.');
    }
    const packed = outbox === undefined ? composed : await outbox.pack(composed);
    return await this.scheduler.run(simplexUserId, `sendComposed:${String(groupId)}`, async () =>
      chat.apiSendMessages([T.ChatType.Group, groupId], packed),
    );
  }

  /**
   * Send text into a group as whichever bot owns it.
   *
   * For the paths that hold a group id and NOT a bot: the recital, whose beats two
   * onward are sent by a queue job minutes after the message object is gone. Throws on
   * an unknown owner rather than sending as the active profile, which would read one
   * bot's book into another bot's group.
   */
  async sendGroupTextAsOwner(groupId: number, text: string, quotedItemId?: number): Promise<T.AChatItem[]> {
    const owner = this.ownership.owner(groupId);
    if (owner === undefined) throw new UnknownGroupOwnerError(groupId);
    return await this.sendGroupText(owner, groupId, text, quotedItemId);
  }

  /**
   * The recent items of a group, read as its owner (D-224): the files.watch
   * job checks a sent item's fileStatus here, through the scheduler like
   * every other command (D-171). Returns the SDK's untyped chat rows; the
   * caller parses defensively.
   */
  async readGroupItemsAsOwner(groupId: number, count: number): Promise<unknown> {
    const owner = this.ownership.owner(groupId);
    if (owner === undefined) throw new UnknownGroupOwnerError(groupId);
    return await this.runForGroup(groupId, 'readGroupItems', async () =>
      (this.chat as unknown as { apiGetChat(t: unknown, id: number, n: number): Promise<unknown> })
        .apiGetChat('group', groupId, count),
    );
  }

  /**
   * How long the CORE keeps its own copy, for one hosted profile (CCB-S5-054, D-240).
   *
   * ── WHY THIS IS HERE AT ALL ──────────────────────────────────────────────────
   *
   * The archive sweep empties Postgres of content nobody consented to. The core holds a
   * SECOND full copy on the same disk and prunes NOTHING by default: measured on the
   * production host, all six groups had `chat_item_ttl` NULL, and 2,709 of 2,714 items a
   * member had DELETED still held their text, because `fullDelete` is off by default and
   * a delete later than 78 hours is refused outright. A retention promise kept in one
   * database and broken in the one beside it is not a promise.
   *
   * ── THE GRAMMAR, READ FROM THE PARSER RATHER THAN GUESSED (D-209) ────────────
   *
   * The SDK 6.5.4 wraps no TTL command, and `bots/api/COMMANDS.md` predates the feature.
   * `src/Simplex/Chat/Library/Commands.hs` at v6.5.4 settles it in one line:
   *
   *     "/_ttl " *> (APISetChatItemTTL <$> A.decimal <* A.space <*> A.decimal)
   *     "/_ttl " *> (APIGetChatItemTTL <$> A.decimal)
   *
   * so the setter is `/_ttl <userId> <seconds>` and the getter is `/_ttl <userId>`, and
   * the alternatives are ordered such that two decimals reach the setter. The core's own
   * friendly vocabulary maps to the same integers (`ciTTL`): day 86400, week 604800,
   * month 2592000, year 31536000, **none 0**. Zero is what NULL behaves as - the expiry
   * thread is not started at 0 - so 0 is how retention is turned off again.
   *
   * ── AND ONE THING THE OPERATOR MUST BE TOLD BEFORE PRESSING IT ───────────────
   *
   * `APISetChatItemTTL` does not merely apply going forward. Its handler runs
   * `expireChatItems user newTTL True` immediately whenever the new TTL is shorter than
   * the old one or the old one was 0, which is every first use. Setting a month deletes
   * everything older than a month from the core AT ONCE. The console says so above the
   * control, because a control that silently erases a year of history the first time it
   * is pressed is not one an operator can consent to.
   *
   * THROUGH THE SCHEDULER, like everything else. The command carries an explicit user id
   * and that is precisely why it must be scheduled: D-171 records that the core CHECKS a
   * named id against the active user and refuses with `differentActiveUser`. Naming a
   * user makes a command refusable, not unmisroutable.
   */
  async setChatItemTTL(simplexUserId: number, seconds: number): Promise<void> {
    const chat = this.requireChat();
    if (!Number.isInteger(seconds) || seconds < 0) {
      throw new Error(`setChatItemTTL: ${String(seconds)} is not a whole number of seconds.`);
    }
    const command = `/_ttl ${String(simplexUserId)} ${String(seconds)}`;
    try {
      await this.scheduler.run(simplexUserId, `setChatItemTTL:${String(simplexUserId)}`, () =>
        chat.sendChatCmd(command),
      );
    } catch (err) {
      throw new Error(
        `The core rejected the retention command (/_ttl <userId> <seconds>): ${describeChatError(err)}`,
      );
    }
    log.info('runtime: set the core item retention', { simplexUserId, seconds });
  }

  /**
   * What the core's retention is set to for one profile, in seconds. 0 means no expiry.
   *
   * Read back rather than remembered: the setting lives in the core's own database, the
   * console must not present our copy of a number as the core's state (D-205), and this
   * is the only instrument that can tell "we set it" from "it is set".
   */
  async getChatItemTTL(simplexUserId: number): Promise<number> {
    const chat = this.requireChat();
    const response = (await this.scheduler.run(
      simplexUserId,
      `getChatItemTTL:${String(simplexUserId)}`,
      () => chat.sendChatCmd(`/_ttl ${String(simplexUserId)}`),
    )) as { chatItemTTL?: number | null } | null;
    // `CRChatItemTTL` carries `Maybe Int64`, and the absent case is the same state as 0:
    // no expiry configured. Returning null here would make every caller re-decide that.
    const ttl = response?.chatItemTTL;
    return typeof ttl === 'number' && Number.isFinite(ttl) ? ttl : 0;
  }

  /** The composed-message form of {@link sendGroupTextAsOwner}. */
  async sendGroupComposedAsOwner(
    groupId: number,
    composed: T.ComposedMessage[],
  ): Promise<T.AChatItem[]> {
    const owner = this.ownership.owner(groupId);
    if (owner === undefined) throw new UnknownGroupOwnerError(groupId);
    return await this.sendGroupComposed(owner, groupId, composed);
  }

  /**
   * Edit one of her own sent messages in place, as the bot that owns the group
   * (CCB-S5-032). The bridge uses this to make a source edit reach the copy: one
   * authoritative copy in the group, and SimpleX clients mark it "edited" natively,
   * so the correction is visible without a second announcement.
   *
   * `liveMessage` is typed as the literal `false` by the SDK and is passed
   * explicitly; an unchanged edit answers `chatItemNotChanged`, which the typed
   * helper surfaces as a throw the CALLER treats as success-shaped (nothing to move).
   */
  async updateGroupItemAsOwner(
    groupId: number,
    itemId: number,
    msgContent: T.MsgContent,
  ): Promise<void> {
    const owner = this.ownership.owner(groupId);
    if (owner === undefined) throw new UnknownGroupOwnerError(groupId);
    const chat = this.requireChat();
    await this.scheduler.run(owner, `updateItem:g${String(groupId)}`, async () => {
      await chat.apiUpdateChatItem(T.ChatType.Group, groupId, itemId, msgContent, false);
    });
  }

  /**
   * Delete her own sent messages FOR EVERYONE, as the bot that owns the group
   * (CCB-S5-032). Distinct from {@link deleteChatItems} on purpose: that one is
   * `Internal` (the consent-erasure path, local core rows only), while a bridge
   * withdrawal must reach members' clients, which is `Broadcast`. Two methods
   * rather than a mode flag, so a future caller cannot pick the wrong scope by
   * defaulting.
   */
  async deleteGroupItemsBroadcastAsOwner(
    groupId: number,
    itemIds: readonly number[],
  ): Promise<void> {
    const owner = this.ownership.owner(groupId);
    if (owner === undefined) throw new UnknownGroupOwnerError(groupId);
    const chat = this.requireChat();
    await this.scheduler.run(owner, `deleteBroadcast:g${String(groupId)}`, async () => {
      await chat.apiDeleteChatItems(T.ChatType.Group, groupId, [...itemIds], T.CIDeleteMode.Broadcast);
    });
  }

  /** Every group a hosted profile holds, as the index last saw them. */
  groupsOf(simplexUserId: number): OwnedGroup[] {
    return this.ownership.groupsOf(simplexUserId);
  }

  /**
   * Set or clear a reaction, working around a known SDK defect (§10).
   *
   * `ChatApi.apiChatItemReaction` checks the response against `chatItemsDeleted` and
   * throws otherwise. `/_reaction` answers `chatItemReaction` in BOTH directions, so
   * the guard is never satisfied and both add and remove throw ALTHOUGH THE OPERATION
   * SUCCEEDED. The thrown `ChatCommandError` carries the successful response on
   * `.response` while `.chatError` is `undefined`, so a handler inspecting `.chatError`
   * logs an empty error, which is what makes it expensive to diagnose.
   *
   * Present in 6.5.4 and 7.0.0-beta.3; reported upstream as PR #7109, open. Verified
   * present in the installed 6.5.4 (`dist/api.js`), so this workaround is required, not
   * defensive.
   */
  async setReaction(
    simplexUserId: number,
    chatType: T.ChatType,
    chatId: number,
    chatItemId: number,
    add: boolean,
    reaction: T.MsgReaction,
  ): Promise<void> {
    const chat = this.requireChat();
    await this.scheduler.run(simplexUserId, `reaction:${chatItemId}`, async () => {
      const cmd = CC.APIChatItemReaction.cmdString({
        chatRef: { chatType, chatId },
        chatItemId,
        add,
        reaction,
      });
      const r = (await chat.sendChatCmd(cmd)) as { type: string };
      if (r.type === 'chatItemReaction' || r.type === 'chatItemsDeleted') return;
      throw new Error(`Runtime: reaction on item ${chatItemId} answered ${r.type}.`);
    });
  }

  /** A reaction of hers on a message in one of her groups, as the bot that holds the group (CCB-S6-070). */
  async reactInGroup(simplexUserId: number, groupId: number, itemId: number, emoji: string): Promise<void> {
    await this.setReaction(simplexUserId, T.ChatType.Group, groupId, itemId, true, { type: 'emoji', emoji });
  }

  private requireChat(): api.ChatApi {
    if (this.chatApiInstance === undefined) {
      throw new Error('Runtime: not started.');
    }
    return this.chatApiInstance;
  }
}

/**
 * The emoji the core accepts, verified one fresh message per emoji against a live group
 * (briefing §10).
 *
 * CODE POINTS MATTER and the near-identical neighbours are rejected: `😀 U+1F600` is
 * accepted, `😃 U+1F603` is not; `😢 U+1F622` is accepted, `😔 U+1F614` is not. Anything
 * outside this set answers `commandError`. Listed here so a caller picks from it rather
 * than discovering the rejection at runtime.
 */
export const ACCEPTED_REACTIONS: readonly string[] = Object.freeze([
  '\u{1F44D}', // 👍
  '\u{1F44E}', // 👎
  '\u{1F600}', // 😀
  '\u{1F602}', // 😂
  '\u{1F622}', // 😢
  '❤', //    ❤
  '\u{1F680}', // 🚀
  '✅', //    ✅
]);

/** Rejected by the core although they look interchangeable with accepted ones. */
export const REJECTED_REACTIONS: readonly string[] = Object.freeze([
  '\u{1F603}', // 😃
  '\u{1F614}', // 😔
  '\u{1F62D}', // 😭
  '\u{1F923}', // 🤣
  '\u{1F389}', // 🎉
  '✔', //    ✔
  '\u{1F44F}', // 👏
  '\u{1F44C}', // 👌
]);

/**
 * Reduce an SDK event to what routing needs.
 *
 * The five event types that carry no user become `userId: null` rather than
 * `undefined`, so an unattributable event is a value the router must handle rather than
 * a missing field that reads as profile zero.
 */
/**
 * A stable identity for the REAL group behind one profile's `GroupInfo` (CCB-S5-001).
 *
 * The group id cannot answer "are two of my bots in the same group", because two
 * profiles in one group hold two rows with two different ids (see `ownership.ts`). These
 * two fields can, and they are taken in order of how much they actually prove:
 *
 *   `publicGroup.publicGroupId` the group's own identifier, shared by every member.
 *                              Present for public groups, which is what this product is.
 *   `viaGroupLinkUri`          the link the profile joined through. Two bots that used
 *                              the same invitation link joined the same group.
 *
 * Returns null when the core reports neither, and null MUST NOT be read as "not shared":
 * it means the question cannot be answered from what the core gave us. The display name
 * is deliberately NOT a fallback - a group admin can rename a group, and two unrelated
 * groups can be called the same thing, so it would produce both false matches and false
 * misses on a question whose wrong answer duplicates the archive.
 */

/**
 * The group id inside a `newPreparedChat` answer, or null (CCB-S5-038, D-197).
 *
 * Structural rather than typed, because the SDK has no type for this response: it is
 * `CRNewPreparedChat` in the core and nothing in `@simplex-chat/types` names it. It looks for
 * a group id in the shapes the core uses and returns null for anything else, so an unexpected
 * answer becomes a refusal upstream rather than a number.
 */

/**
 * A command string with any SimpleX link reduced to its shape (CCB-S5-040).
 *
 * The command is logged so a parser rejection names its input, and the SHAPE is the thing in
 * question. The link itself is the operator's and is a credential to a room, so it is
 * replaced by its scheme and length: enough to see that an argument was present and roughly
 * how long, which is what a "Failed reading: empty" needs, and not enough to join anything.
 */
export function redactLink(command: string): string {
  return command.replace(
    /(https?:\/\/|simplex:\/\/)\S+/g,
    (m) => `${m.slice(0, m.indexOf('//') + 2)}<link:${String(m.length)}chars>`,
  );
}

export function preparedGroupIdOf(response: unknown): number | null {
  const seen = new Set<unknown>();
  const walk = (node: unknown, depth: number): number | null => {
    if (depth > 6 || node === null || typeof node !== 'object' || seen.has(node)) return null;
    seen.add(node);
    const record = node as Record<string, unknown>;
    // `groupInfo.groupId` is the shape every group-carrying response uses.
    const info = record['groupInfo'];
    if (info !== null && typeof info === 'object') {
      const id = (info as Record<string, unknown>)['groupId'];
      if (typeof id === 'number') return id;
    }
    for (const value of Object.values(record)) {
      const found = walk(value, depth + 1);
      if (found !== null) return found;
    }
    return null;
  };
  return walk(response, 0);
}

export function sharedGroupKey(group: T.GroupInfo): string | null {
  const publicId = group.groupProfile.publicGroup?.publicGroupId;
  if (typeof publicId === 'string' && publicId.length > 0) return `pub:${publicId}`;
  const link = group.viaGroupLinkUri;
  if (typeof link === 'string' && link.length > 0) return `link:${link}`;
  return null;
}

export function toRoutable(tag: string, event: unknown): RoutableEvent {
  const user = (event as { user?: { userId?: unknown } } | null)?.user;
  const userId = typeof user?.userId === 'number' ? user.userId : null;
  return { type: tag, userId, payload: event };
}

/**
 * Check that the core says the send came from the profile it was meant to.
 *
 * This is the assertion the scheduler exists to make unnecessary, kept anyway because
 * the failure it guards is silent. If the scheduler ever regresses, this turns a
 * wrong-profile message in the archive into an error at the send site.
 */
export function assertSentAs(
  reportedUserId: number | undefined,
  intendedUserId: number,
  where: string,
): void {
  if (reportedUserId === undefined) {
    log.warn('runtime: send response carried no user, cannot verify attribution', {
      where,
      intendedUserId,
    });
    return;
  }
  if (reportedUserId !== intendedUserId) {
    throw new Error(
      `Runtime: send to ${where} was issued for SimpleX user ${intendedUserId} but the ` +
        `core reports it was sent by user ${reportedUserId}. The active-user scheduler ` +
        `has been bypassed or has regressed; this message would have been archived ` +
        `against the wrong profile.`,
    );
  }
}
