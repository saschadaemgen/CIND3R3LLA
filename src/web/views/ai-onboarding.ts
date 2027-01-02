/**
 * Engine, Bot setup (CCB-S6-035): create a bot, step by step, and connect the one being
 * edited.
 *
 * Two views of one address. `?new=1` is the wizard: a form of four steps that slide, every
 * one of them readable and the form submittable with no script at all. Without it the page
 * is the setup of ONE bot, the one the top bar names: its contact address, the people who
 * asked to reach it, the groups it was invited to, its name, its words and its picture.
 *
 * Every step that touches SimpleX runs in `src/bot/runtime/admin-actions.ts` against the
 * running runtime, as the bot it was GIVEN, and the stored state advances only on what the
 * core actually returned. This file renders and routes; it decides none of that.
 *
 * The page's old address was `/ai/onboarding`. Its forms still post there and the picture
 * is still read from there; only the page itself moved.
 */

import type { FastifyInstance } from 'fastify';
import {
  createBotOnboardingProfile,
  deleteBotOnboardingProfile,
  listBotOnboardingProfiles,
  recordContactAddress,
  resetBotOnboardingWorkflow,
  setBotAvatarPath,
  updateBotOnboardingProfile,
  type BotCreationInput,
  type BotOnboardingInput,
  type BotOnboardingProfile,
  type CommandRegistryMode,
  type GroupInvitationMode,
  type PolicyActivationMode,
  type SdkGroupRole,
} from '../../profiles/bot-onboarding.js';
import {
  ASSET_MAX_BYTES,
  AssetError,
  resolveAssetPath,
  storeChapterImage,
} from '../../media/assets.js';
import { log } from '../../log.js';
import { decideFaces } from '../../bot/runtime/faces.js';
import { describeChatError } from '../../bot/runtime/chat-error.js';
import { loadAvatarDataUri } from '../../bot/avatar.js';
import {
  acceptContactRequest,
  createOrShowBotAddress,
  hostedIdentity,
  joinInvitedGroup,
  rejectContactRequest,
  runtimeAdminAvailable,
  applyBotFaceNow,
  RuntimeActionUnavailableError,
  type HostedIdentity,
} from '../../bot/runtime/admin-actions.js';
import {
  listGroupInvitations,
  recordJoinedGroup,
  type BotGroupInvitation,
} from '../../profiles/group-invitations.js';
import {
  listContactRequests,
  recordAcceptedContactRequest,
  recordRejectedContactRequest,
  type BotContactRequest,
} from '../../profiles/contact-requests.js';
import {
  BASE_CHARACTER_MAX_CHARS,
  DEFAULT_PERSONALITY,
  normalizePersonality,
} from '../../interaction/personality.js';
import { WAKE_WORD_MAX_CHARS } from '../../interaction/settings.js';
import { botIdentity, type BotIdentityFacts } from '../../profiles/bot-identity.js';
import { listSettingOverridesForBot } from '../../db/interaction-overrides.js';
import { resolveSelectedBot } from '../selected-bot.js';
import { serviceDown } from './bots.js';
import { addButton, addPage, addScreen, type Adder } from '../panel/add.js';
import { escapeHtml, html, page, raw, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import {
  atWork,
  actionForm,
  factList,
  field,
  fmtDate,
  notice,
  pageHead,
  row,
  section,
  tag,
  textLink,
  type Control,
  symbolFor,
} from './ui.js';
import { setBotProfileWords } from '../../profiles/service.js';
import { failureText } from '../failure.js';

/**
 * The roles a SimpleX group knows, lowest first. The order and the values are what the
 * record stores and what the form has always offered.
 */
const GROUP_ROLES: readonly (readonly [SdkGroupRole, string])[] = [
  ['relay', 'Relay'],
  ['observer', 'Observer'],
  ['author', 'Author'],
  ['member', 'Member'],
  ['moderator', 'Moderator'],
  ['admin', 'Admin'],
  ['owner', 'Owner'],
];

/**
 * What a failed onboarding step tells the operator (CCB-S5-018, D-171).
 *
 * Every action on this page issues a SimpleX command - create the address, accept or
 * reject a contact request, join the invited group, apply the face - so every failure
 * here can be an SDK `ChatAPIError`, whose `.message` is the literal pointer string
 * "Chat command error (see chatError property)". This function used to return exactly
 * that, on a page whose whole job is telling the operator why a step did not work.
 *
 * `describeChatError` returns a plain error's message verbatim, so the non-SDK
 * refusals this page relies on (`RuntimeActionUnavailableError` and its named
 * sentences) read exactly as they did.
 */
function errorMessage(error: unknown): string {
  return describeChatError(error);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function checked(value: unknown): boolean {
  return value === 'true' || value === '1' || value === 'on';
}

function positiveInteger(value: unknown, label: string, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;

  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : Number.NaN;

  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }

  return parsed;
}

function optionalPositiveInteger(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;

  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : Number.NaN;
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseCommands(value: unknown): unknown[] {
  const source = text(value).trim();
  if (!source) return [];

  const parsed = JSON.parse(source) as unknown;
  if (!Array.isArray(parsed)) throw new Error('Custom commands must be a JSON array.');

  return parsed;
}

/**
 * The slug's format, as the browser must receive it (CCB-S5-010).
 *
 * ── THE HYPHEN HAS TO BE ESCAPED, AND IT WAS NOT ─────────────────────────────
 *
 * This was written inline as `[a-z0-9][a-z0-9-]{1,62}` and had been since the field was
 * added. Browsers compile `pattern` in regex **`v` mode**, where an unescaped `-` inside a
 * character class is a syntax error, so the pattern NEVER COMPILED: it threw on every
 * validation attempt and the constraint was silently dropped. Measured in the console rather
 * than reasoned about, because that is the only way this was ever going to surface: with the
 * old pattern, an input holding `NOT a slug!!` reported itself **valid**. The client-side
 * format check has therefore never once run, and the server's `profileSlug` has been the only
 * thing keeping a bad key out. It did its job, which is why nobody noticed.
 *
 * A constant rather than an inline string so `verify:bot-creation-form` can compile it in
 * both `u` and `v` mode and fail if it ever stops being valid in either. Written with `\\-`
 * in the source so a single backslash reaches the HTML: inside a template literal `\-` is a
 * NonEscapeCharacter and cooks away to a bare `-`, which would put the defect straight back.
 */
export const SLUG_PATTERN = '[a-z0-9][a-z0-9\\-]{1,62}';

function defaults(): BotCreationInput {
  return {
    slug: '',
    displayName: '',
    // Empty, and filled in the browser from the bot name as it is typed. Seeding it here
    // would mean rendering a wake word for a bot with no name yet (CCB-S5-009).
    wakeWord: '',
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
    // Mid dials and no character (CCB-S4-029). The wizard collects the character, which
    // is the part only a person can write; the dials are left at their middle and are
    // turned on the Personality page, where each one shows what its value means.
    personality: { ...DEFAULT_PERSONALITY },
  };
}

function formInput(body: Record<string, unknown>): BotCreationInput {
  return {
    slug: text(body['slug']),
    displayName: text(body['displayName']),
    // Present on the create form only. The edit form posts nothing here and the update
    // path ignores it, which is why `BotCreationInput` and not `BotOnboardingInput` carries
    // it: the type says which of the two forms owns the field.
    wakeWord: text(body['wakeWord']),
    enabled: checked(body['enabled']),
    createAddress: checked(body['createAddress']),
    updateAddress: checked(body['updateAddress']),
    updateProfile: checked(body['updateProfile']),
    autoAcceptContacts: checked(body['autoAcceptContacts']),
    welcomeMessage: text(body['welcomeMessage']),
    businessAddress: checked(body['businessAddress']),
    allowFiles: checked(body['allowFiles']),
    commandRegistryMode: text(body['commandRegistryMode']) as CommandRegistryMode,
    customCommands: parseCommands(body['customCommands']),
    useBotProfile: checked(body['useBotProfile']),
    logContacts: checked(body['logContacts']),
    logNetwork: checked(body['logNetwork']),
    groupInvitationMode: text(body['groupInvitationMode']) as GroupInvitationMode,
    expectedGroupRole: text(body['expectedGroupRole']) as SdkGroupRole,
    roleVerificationRequired: checked(body['roleVerificationRequired']),
    policyActivationMode: text(body['policyActivationMode']) as PolicyActivationMode,
    remoteCommandsEnabled: checked(body['remoteCommandsEnabled']),
    persistentChangesEnabled: checked(body['persistentChangesEnabled']),
    contactRequestRetentionHours: positiveInteger(
      body['contactRequestRetentionHours'],
      'Contact request retention',
      168,
    ),
    groupInvitationRetentionHours: positiveInteger(
      body['groupInvitationRetentionHours'],
      'Group invitation retention',
      168,
    ),
    maxPendingContactRequests: positiveInteger(
      body['maxPendingContactRequests'],
      'Maximum pending contact requests',
      100,
    ),
    // The wizard posts the base character only. The dials are absent from this form on
    // purpose, and `normalizePersonality` fills them with the middle value rather than
    // with zero, so a wizard save can never dial a bot to the bottom of every axis by
    // omission. Only creation reads this: `updateBotOnboardingProfile` writes no
    // personality column, so an edit cannot clear a character however it posts.
    personality: normalizePersonality({ baseCharacter: text(body['baseCharacter']) }),
  };
}

/* ── Small parts ───────────────────────────────────────────────────────── */

type Attrs = Record<string, string | number | true>;

function attrs(a: Attrs): SafeHtml {
  return raw(
    Object.entries(a)
      .map(([name, value]) => (value === true ? name : `${name}="${escapeHtml(String(value))}"`))
      .join(' '),
  );
}

/**
 * A text field carrying more than `field.text` does: the lengths and the pattern the browser
 * checks by itself, and the hooks the wizard's script reads.
 */
function textControl(name: string, value: string, a: Attrs = {}): Control {
  return {
    name,
    changed: false,
    html: html`<span class="fw"
      ><input class="fd" type="text" name="${name}" value="${value}" data-ctl="${name}" ${attrs(a)}
    /></span>`,
  };
}

/** What the browser says when the internal key does not fit its pattern. */
const SLUG_TITLE = 'Lower-case letters, digits and hyphens. It starts with a letter or a digit.';

/**
 * The page the bot picker sent him from, if it is safe to send him back (CCB-S5-036).
 *
 * The same three refusals `safeReturn` makes in `select-bot.ts`, and for the same reason: a
 * querystring is untrusted whatever rendered it, and an open redirect on an authenticated
 * console takes a signed-in operator to a page of somebody else's choosing while everything
 * still looks like the admin. Empty means "no round trip", which lands him here.
 */
function safeReturnTo(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '';
  return raw;
}

/** A line of numbered steps: done, the one that is next, and the ones after it. */
function stepsLine(label: string, names: readonly string[], done: number, wizard = false): SafeHtml {
  return html`<ol class="stp${wizard ? ' wz-js' : ''}" aria-label="${label}" ${wizard ? raw('data-setup-steps') : ''}>
    ${names.map(
      (name, index) =>
        html`<li data-state="${index < done ? 'done' : index === done ? 'now' : 'next'}"${index === done ? raw(' aria-current="step"') : ''}>
          <span class="stn">${String(index + 1)}</span><span>${name}</span>${wizard
            ? ''
            : html`<span class="stv">${index < done ? ', done' : index === done ? ', next' : ', not yet'}</span>`}
        </li>`,
    )}
  </ol>`;
}

/**
 * What every save of the record sends along unseen, exactly as it always did.
 *
 * Plus ONE field the old forms did not send: the stored auto-reply (`welcome_message`). No
 * form has offered it for a long time and nothing reads it (the greeting is its own page),
 * but the handler reads every field of the record, so a save that did not carry it wrote an
 * empty one over whatever was stored. Carried, a save leaves it as it is.
 *
 * ── AND THE SEVEN ANSWERS NOTHING READS (CCB-S6-035, point 16) ────────────────
 *
 * Whether contacts are accepted without asking, whether files are taken, how an invitation is
 * joined, whether the role is checked first, how its abilities are switched on, and the two
 * chat switches: seven columns on the bot's record that the form always wrote and that no
 * part of the service reads. A control with no working function behind it is not shown, so
 * they are no longer offered. They are CARRIED instead, each with the value the record holds,
 * so a save changes none of them and a new bot is stored with the defaults it always got.
 * What happens in their place is said once, where the requests and the invitations stand.
 */
function carried(input: BotOnboardingInput): Record<string, string | number> {
  return {
    welcomeMessage: input.welcomeMessage,
    autoAcceptContacts: String(input.autoAcceptContacts),
    allowFiles: String(input.allowFiles),
    groupInvitationMode: input.groupInvitationMode,
    roleVerificationRequired: String(input.roleVerificationRequired),
    policyActivationMode: input.policyActivationMode,
    remoteCommandsEnabled: String(input.remoteCommandsEnabled),
    persistentChangesEnabled: String(input.persistentChangesEnabled),
    createAddress: String(input.createAddress),
    updateAddress: String(input.updateAddress),
    updateProfile: String(input.updateProfile),
    businessAddress: String(input.businessAddress),
    commandRegistryMode: input.commandRegistryMode,
    customCommands: JSON.stringify(input.customCommands),
    useBotProfile: String(input.useBotProfile),
    logContacts: String(input.logContacts),
    logNetwork: String(input.logNetwork),
    contactRequestRetentionHours: input.contactRequestRetentionHours,
    groupInvitationRetentionHours: input.groupInvitationRetentionHours,
    maxPendingContactRequests: input.maxPendingContactRequests,
  };
}

/* ── The wizard ────────────────────────────────────────────────────────── */

const WIZARD_STEPS = ['Name', 'Character', 'Start', 'Check and create'] as const;

/**
 * One step: an ordinary section of the panel, in a wrapper the script can slide. With no
 * script the wrapper does nothing and the sections simply stand under each other.
 */
function wizardStep(
  index: number,
  purpose: string | SafeHtml,
  content: { rows?: SafeHtml[]; advanced?: SafeHtml[]; body?: SafeHtml },
  scriptOnly = false,
): SafeHtml {
  const title = WIZARD_STEPS[index] ?? '';
  return html`<div
    class="wzs${scriptOnly ? ' wz-js' : ''}"
    data-setup-step="${String(index)}"
    data-step-title="${title}"
  >
    ${section({ title: `Step ${String(index + 1)}: ${title}`, id: `step-${String(index + 1)}`, purpose, ...content })}
  </div>`;
}

/**
 * Creating a bot, in four steps.
 *
 * ── A FORM IN THE PAGE, NOT A DIALOG ─────────────────────────────────────────
 *
 * It was a `<dialog>` that only a script could open, so with no script there was no way to
 * create a bot at all. It is the page now: with no script every step stands under the one
 * before it and one button sends the form; with the script the steps slide, one at a time.
 *
 * ── AND THE THREE DEFECTS THIS FORM HAS SHIPPED ──────────────────────────────
 *
 * A step that is not on screen is still in the form, so a required field on it still blocks
 * the send. The script therefore brings the step with the first refused field back before
 * the browser reports it (D-162, CCB-S5-010); the pattern of the internal key is the
 * constant that compiles in the mode browsers use (D-164); and a button the script has
 * switched off looks switched off, because the panel styles `:disabled`.
 */
function wizard(csrf: string, input: BotCreationInput, returnTo: string, cancelHref: string | null): SafeHtml {
  const name = wizardStep(0, 'What it is called, what wakes it, and the key its record is filed under.', {
    rows: [
    row({
      id: 'new-displayname',
      label: 'Bot name',
      hint: 'The name members see in SimpleX. Up to 80 characters.',
      control: textControl('displayName', input.displayName, {
        required: true,
        maxlength: 80,
        autocomplete: 'off',
        'data-review-source': 'displayName',
        'data-wake-source': true,
      }),
    }),
    row({
      id: 'new-wakeword',
      label: 'Wake word',
      // Asked for and not derived in silence (CCB-S5-009): a bot shown as SANCH3Z should
      // answer to Sanchez, and nothing in the code can know that.
      hint: html`This is what members call it, and it is what wakes it. It starts as the bot name and you
        can change it: a bot shown as SANCH3Z probably answers better to Sanchez. Two bots cannot share
        one, because both would answer the same sentence. Later it is changed under
        <a href="/conversation/addressing">Addressing</a>.`,
      control: textControl('wakeWord', input.wakeWord, {
        required: true,
        minlength: 2,
        maxlength: WAKE_WORD_MAX_CHARS,
        autocomplete: 'off',
        'data-wake-word': true,
        'data-review-source': 'wakeWord',
      }),
    }),
    row({
      id: 'new-slug',
      label: 'Internal key',
      hint: 'The short name its record and the record of changes are filed under. Members never see it. It starts from the bot name: 2 to 63 lower-case letters, digits and hyphens.',
      control: textControl('slug', input.slug, {
        required: true,
        minlength: 2,
        maxlength: 63,
        pattern: SLUG_PATTERN,
        title: SLUG_TITLE,
        autocomplete: 'off',
        'data-review-source': 'slug',
        'data-derive': 'slug',
      }),
    }),
    ],
  });

  const character = wizardStep(1, 'Who it is. This is the one part only you can write.', {
    rows: [
    row({
      id: 'new-basecharacter',
      label: 'Base character',
      // Collected here and edited on the Personality page (CCB-S4-029).
      hint: html`Who it is, in your own words. It stands at the top of everything the language model is
        told when it answers in conversation. You may leave it empty and write it later under
        <a href="/character/personality">Personality</a>, where its history and the five dials are too. A
        new bot starts with no history and with every dial in the middle.`,
      control: field.area('baseCharacter', input.personality.baseCharacter, {
        rows: 5,
        maxlength: BASE_CHARACTER_MAX_CHARS,
        placeholder: 'Who it is, in your own words.',
      }),
    }),
    ],
  });

  const start = wizardStep(2, 'Whether the service runs it, and the role you mean to give it.', {
    rows: [
    row({
      id: 'new-enabled',
      label: 'Start it with the service',
      hint: 'On: the service starts this bot whenever it starts, the first time at its next restart. Off: the bot is kept here and not started.',
      control: field.toggle('enabled', input.enabled, { value: 'true' }),
    }),
    row({
      id: 'new-expectedgrouprole',
      label: 'Role you expect it to hold in a group',
      hint: 'The role you mean to give it in SimpleX. Once it has joined a group, this page shows the role it really holds beside this one. It grants and changes nothing.',
      control: field.select('expectedGroupRole', input.expectedGroupRole, GROUP_ROLES),
    }),
    ],
  });

  const review = wizardStep(
    3,
    'A last look. Go back to change anything.',
    {
      body: html`<dl class="kv">
      <div>
        <dt>Bot name</dt>
        <dd data-review-value="displayName"></dd>
      </div>
      <div>
        <dt>Wake word</dt>
        <dd data-review-value="wakeWord"></dd>
      </div>
      <div>
        <dt>Internal key</dt>
        <dd data-review-value="slug"></dd>
      </div>
      <div>
        <dt>Base character</dt>
        <dd data-review-value="baseCharacter" data-set="Written" data-empty="Not written yet"></dd>
      </div>
      <div>
        <dt>Started with the service</dt>
        <dd data-review-value="enabled" data-on="Yes" data-off="No, kept here and not started"></dd>
      </div>
      <div>
        <dt>Role you expect in a group</dt>
        <dd data-review-value="expectedGroupRole"></dd>
      </div>
    </dl>`,
    },
    true,
  );

  return html`<form method="post" action="/ai/onboarding" class="wz bleed" data-setup-form data-done="Added">
    <input type="hidden" name="_csrf" value="${csrf}" />
    <input type="hidden" name="action" value="create-profile" />
    ${returnTo !== '' ? html`<input type="hidden" name="returnTo" value="${returnTo}" />` : ''}
    ${Object.entries(carried(input)).map(
      ([key, value]) => html`<input type="hidden" name="${key}" value="${String(value)}" />`,
    )}
    ${stepsLine('The steps of creating a bot', WIZARD_STEPS, 0, true)}
    <div class="wzv" data-setup-view>
      <div class="wzt" data-setup-track>${name}${character}${start}${review}</div>
    </div>
    <p class="cb mut">
      Creating stores the bot in this panel, with its own wake word and its own set of nickname retorts.
      Nothing is sent to SimpleX yet: a bot that is started with the service gets its SimpleX profile at
      the next start of the service, and its contact address when you ask for one on this page afterwards.
    </p>
    <div class="errw"><p class="err" role="alert" data-add-error></p></div>
    <div class="do">
      <button type="button" class="bt b2 wz-js" data-setup-back hidden>Back</button>
      <button type="button" class="bt b1 solid wz-js" data-setup-next>Continue</button>
      <button type="submit" class="bt b1 solid" data-setup-finish>Add this bot</button>
      ${cancelHref === null
        ? html`<button type="button" class="bt b2" data-add-close>Cancel</button>`
        : html`<a class="bt b2" href="${cancelHref}">Cancel</a>`}
    </div>
    <p class="fs-lbl mut sm wz-js" data-setup-step-label aria-live="polite"></p>
  </form>`;
}

/** The one screen that adds a bot, on Bot setup and on System, Bots. */
export function botAdder(csrf: string, returnTo: string, input: BotCreationInput = defaults(), cancelHref: string | null = null): Adder {
  return {
    id: 'new-bot',
    label: 'Add a bot',
    lead: 'Four steps. Only the first asks for something you must fill in; everything can be changed afterwards.',
    page: 'engine:bot-setup',
    at: '/engine/bot-setup',
    own: `/engine/bot-setup?new=1${returnTo === '' ? '' : `&returnTo=${encodeURIComponent(returnTo)}`}`,
    action: '/ai/onboarding',
    csrf,
    save: 'Add this bot',
    form: wizard(csrf, input, returnTo, cancelHref),
    wide: true,
  };
}

/* ── One bot: where it stands ──────────────────────────────────────────── */

const CONNECT_STEPS = ['Contact address', 'Contact', 'Group'] as const;

/** How many of the three steps of connecting are behind this bot. */
function connectDone(state: string): number {
  switch (state) {
    case 'configured':
    case 'error':
      return 0;
    case 'waiting_contact_request':
    case 'contact_request_pending':
      return 1;
    case 'contact_connected':
    case 'waiting_group_invitation':
    case 'group_invitation_pending':
      return 2;
    default:
      return 3;
  }
}

function nextStep(profile: BotOnboardingProfile): { title: string; text: string; href: string; go: string } {
  switch (profile.workflowState) {
    case 'configured':
      return {
        title: 'Create its contact address',
        text: 'The bot is stored here. Its contact address is the link you use to add it as a contact from your own SimpleX app.',
        href: '#address',
        go: 'Contact address',
      };
    case 'waiting_contact_request':
      return {
        title: 'Add it as a contact',
        text: 'Open your own SimpleX app, choose to add a contact and paste the link of the contact address. The request then appears under Contact requests.',
        href: '#address',
        go: 'Contact address',
      };
    case 'contact_request_pending':
      return {
        title: 'Decide the contact request',
        text: 'Somebody used the contact address. Accept the request if it is the one you sent, reject it if it is not.',
        href: '#requests',
        go: 'Contact requests',
      };
    case 'contact_connected':
    case 'waiting_group_invitation':
      return {
        title: 'Invite it into a group',
        text: 'It is a contact now. In your SimpleX app, invite it into the group. The panel cannot send that invitation for you; once it arrives, it appears under Group invitations.',
        href: '#invitations',
        go: 'Group invitations',
      };
    case 'group_invitation_pending':
      return {
        title: 'Decide the group invitation',
        text: 'The bot was invited into a group. Joining puts it in the group with the role the invitation carries, and nothing more.',
        href: '#invitations',
        go: 'Group invitations',
      };
    default:
      return {
        title: 'It is in a group',
        text: 'The three steps are done. The role it holds is shown under Group invitations; which bot records a room is decided under Rooms and bots.',
        href: '/publishing/archive/rooms',
        go: 'Rooms and bots',
      };
  }
}

function runningRow(profile: BotOnboardingProfile, hosted: HostedIdentity | null): SafeHtml {
  if (!profile.enabled) {
    return row({
      id: 'running',
      label: 'Running',
      hint: html`This bot is paused: the service does not start it. Switch
        <a href="#s-enabled">Start it with the service</a> on, then restart the service.`,
      control: tag('paused', 'off'),
    });
  }
  if (hosted !== null) {
    const renamed = hosted.displayName !== profile.displayName;
    return row({
      id: 'running',
      label: 'Running',
      hint:
        hosted.state === 'ready'
          ? `The service runs it as ${hosted.displayName}, SimpleX user ${String(hosted.simplexUserId)}.`
          : `The service runs it as ${hosted.displayName}, SimpleX user ${String(hosted.simplexUserId)}. SimpleX is still starting up (${hosted.state}); it settles a few seconds after a start.`,
      ...(renamed
        ? {
            warn: `SimpleX still knows it as ${hosted.displayName}. The name stored here, ${profile.displayName}, is put on its profile when the service next starts.`,
          }
        : {}),
      control: hosted.state === 'ready' ? tag('running', 'on') : atWork('starting'),
    });
  }
  if (runtimeAdminAvailable()) {
    return row({
      id: 'running',
      label: 'Running',
      hint: 'The service is running without this bot. A bot is picked up when the service starts, so restart the service.',
      control: tag('starts at the next restart'),
    });
  }
  // The same words as System, Bots, from the same place: still starting, failed, or not running.
  const down = serviceDown();
  return row({ id: 'running', label: 'Running', hint: down.line, control: down.tag });
}

/**
 * What the operator has made, in one place (CCB-S5-009 Part 3).
 *
 * Creating a bot left it in a state he could not read: the name it answers to was on one
 * page, whether it had retorts of its own on another, whether it ran on a third.
 *
 * ── THE RETORT STATE IS THE ONE THAT HAS TO BE HONEST ────────────────────────
 *
 * Three states and they are not interchangeable. OWN means text written for this bot.
 * INHERITED means it answers a nickname in another bot's voice about another bot's name.
 * NONE means the nickname path answers nothing at all. An operator who calls a bot by a
 * nickname and gets silence has to be able to tell these apart.
 */
function statusSection(
  profile: BotOnboardingProfile,
  hosted: HostedIdentity | null,
  identity: BotIdentityFacts,
): SafeHtml {
  const next = nextStep(profile);
  const bot = `?bot=${String(profile.id)}`;
  const wakeWarn =
    identity.wakeWordSource === 'shared'
      ? 'It has no wake word of its own and its name yields none, so it answers to the shared default and cannot be told apart from another bot on it. Set one under Addressing.'
      : undefined;
  const retortWarn =
    identity.retortSource === 'inherited'
      ? 'Its retorts are inherited, not its own: it answers a nickname in the voice of another bot, about the name of another bot. Write its own under Nicknames.'
      : identity.retortSource === 'none'
        ? 'It has no retorts, so a member who calls it by a nickname gets no reaction at all. Write some under Nicknames.'
        : undefined;

  return section({
    title: 'Where it stands',
    id: 'status',
    scope: 'bot',
    botName: profile.displayName,
    purpose: 'What this bot is today, and the next thing to do to bring it into a group.',
    rows: [
      html`<div data-identity-panel>
        ${stepsLine('The steps of connecting this bot', CONNECT_STEPS, connectDone(profile.workflowState))}
        ${row({
          id: 'next',
          label: `Next: ${next.title}`,
          hint: next.text,
          control: textLink(next.href, next.go),
        })}
        ${runningRow(profile, hosted)}
        ${row({
          id: 'answers-to',
          label: 'Answers to',
          hint:
            identity.wakeWordSource === 'name'
              ? 'The wake word: what members call it, and what wakes it. It follows the name of the bot, so a rename carries through.'
              : identity.wakeWordSource === 'own'
                ? 'The wake word: what members call it, and what wakes it. You set it, so it stays as it is when the bot is renamed.'
                : 'The wake word: what members call it, and what wakes it.',
          ...(wakeWarn ? { warn: wakeWarn } : {}),
          free: true,
          control: html`<strong>${identity.wakeWord}</strong>
            ${identity.wakeWordSource === 'name'
              ? tag('follows its name')
              : identity.wakeWordSource === 'own'
                ? tag('set by you')
                : tag('the shared default', 'warn')}
            ${textLink(`/conversation/addressing${bot}`, 'Addressing')}`,
        })}
        ${row({
          id: 'retorts',
          label: 'Nickname retorts',
          hint: html`What it answers when a member calls it by a nickname. A nickname is also what the
            <a href="/moderation/rules">moderation rules</a> count, and the retort is what carries their
            warning: without retorts of its own the warnings still go out, but on their own.`,
          ...(retortWarn ? { warn: retortWarn } : {}),
          free: true,
          control: html`${identity.retortSource === 'own'
            ? tag(`${String(identity.retortCount)} of its own`)
            : identity.retortSource === 'inherited'
              ? tag('inherited, not its own', 'warn')
              : tag('none', 'warn')}
          ${textLink(`/conversation/nicknames${bot}`, 'Nicknames')}`,
        })}
      </div>`,
    ],
  });
}

/* ── One bot: the three steps ──────────────────────────────────────────── */

/**
 * Step one: the contact address.
 *
 * It says WHICH SimpleX profile it will act on before it acts, because an address created
 * on the wrong profile in a shared core database is invisible until somebody uses the link.
 * And it tells two facts apart that used to share one sentence (CCB-S5-007): the service not
 * running SimpleX at all, and the service running without THIS bot.
 */
function addressSection(profile: BotOnboardingProfile, csrf: string, hosted: HostedIdentity | null): SafeHtml {
  const common = {
    title: '1. Contact address',
    id: 'address',
    scope: 'bot',
    botName: profile.displayName,
    purpose: 'The link somebody uses to reach this bot directly. It is the first step, and it is how you add the bot as a contact yourself.',
  };

  if (profile.contactAddressLink) {
    const waiting = profile.workflowState === 'waiting_contact_request';
    return section({
      ...common,
      rows: [
        row({
          id: 'address-link',
          label: 'The link',
          hint: 'Open your own SimpleX app, choose to add a contact, and paste this link. The request then appears below for you to accept.',
          control: waiting ? tag('waiting for a contact request') : tag('created'),
        }),
      ],
      body: html`<div class="cb" data-address-panel>
        <code class="code" data-address-link>${profile.contactAddressLink}</code>
        <p class="mut sm">
          Created ${fmtDate(profile.contactAddressCreatedAt ?? profile.updatedAt)} on SimpleX user
          ${profile.contactAddressUserId ?? 'unknown'}.
        </p>
      </div>`,
    });
  }

  if (profile.workflowState !== 'configured') {
    return section({
      ...common,
      rows: [row({ id: 'address-none', label: 'No contact address', hint: 'None is stored for this bot.' })],
    });
  }

  const blocked =
    hosted !== null
      ? undefined
      : !runtimeAdminAvailable()
        ? 'SimpleX is not running in this service right now, so no address can be created. Start the service; this page notices it by itself.'
        : profile.enabled
          ? 'The service is running without this bot, so there is no SimpleX profile to create the address on. A bot is picked up when the service starts: restart the service, and this page notices it by itself.'
          : html`This bot is paused, so the service does not run it and there is no SimpleX profile to create
              the address on. Switch <a href="#s-enabled">Start it with the service</a> on, then restart the
              service.`;
  const on =
    hosted === null
      ? ''
      : ` It is created on the SimpleX profile the service runs for this bot: ${hosted.displayName}, SimpleX user ${String(hosted.simplexUserId)}.` +
        (hosted.state === 'ready'
          ? ''
          : ` SimpleX is still starting up (${hosted.state}); it settles a few seconds after a start.`) +
        (hosted.displayName === profile.displayName
          ? ''
          : ` The name stored here is ${profile.displayName}; the address is created on the profile, whatever it is called.`);

  return section({
    ...common,
    rows: [
      row({
        id: 'address-create',
        label: 'Create the contact address',
        hint: `Asks SimpleX for a contact link for this bot. The step counts as done only when SimpleX returned a link.${on}`,
        ...(blocked ? { blocked } : {}),
        control: actionForm({
          action: '/ai/onboarding',
          csrf,
          label: 'Create the contact address',
          tone: 'primary',
          fields: { action: 'create-address', profileId: profile.id },
          disabled: hosted === null,
        }),
      }),
    ],
  });
}

/**
 * Step two: the contact requests the core reported (CCB-S4-023).
 *
 * EVERY request is listed, because a public contact address can be used by anyone who has
 * it and more than one can be outstanding. Showing only the newest would have the operator
 * accept whichever one the page happened to render.
 */
function requestsSection(
  profile: BotOnboardingProfile,
  requests: readonly BotContactRequest[],
  csrf: string,
): SafeHtml {
  const pending = requests.filter((r) => r.state === 'pending').length;
  const one = (r: BotContactRequest): SafeHtml =>
    row({
      id: `request-${String(r.contactRequestId)}`,
      label: r.requesterName,
      hint: html`Request ${r.contactRequestId}, received
      ${fmtDate(r.receivedAt)}${r.state === 'accepted'
        ? html`, accepted as contact
          ${r.contactId}${r.connectedAt ? html`, connected ${fmtDate(r.connectedAt)}` : ', still connecting'}`
        : r.state === 'rejected'
          ? html`, rejected ${fmtDate(r.resolvedAt ?? r.receivedAt)}`
          : ''}.`,
      free: true,
      control:
        r.state === 'pending'
          ? html`${actionForm({
              action: '/ai/onboarding',
              csrf,
              label: 'Accept',
              tone: 'primary',
              fields: { action: 'accept-contact', profileId: r.botProfileId, contactRequestId: r.contactRequestId },
            })}${actionForm({
              action: '/ai/onboarding',
              csrf,
              label: 'Reject',
              fields: { action: 'reject-contact', profileId: r.botProfileId, contactRequestId: r.contactRequestId },
            })}`
          : tag(r.state),
    });

  return section({
    title: '2. Contact requests',
    id: 'requests',
    scope: 'bot',
    botName: profile.displayName,
    purpose: 'Everybody who used the contact address. A request waits here until you accept or reject it; this panel accepts none by itself. Accepting makes that person a direct contact of the bot and nothing else: it does not put the bot in any group. Rejecting is silent, the sender is not told.',
    ...(pending > 0 ? { aside: tag(`${String(pending)} waiting for you`, 'warn') } : {}),
    rows:
      requests.length === 0
        ? [
            row({
              id: 'request-none',
              label: 'No request yet',
              hint: profile.contactAddressLink
                ? 'Nobody has used the contact address yet.'
                : 'A request can only arrive once the contact address exists.',
            }),
          ]
        : [html`<div data-request-panel>${requests.map(one)}</div>`],
  });
}

/**
 * Step three: the group invitations the core reported (CCB-S4-025).
 *
 * The role is shown three ways on purpose once a group is joined: what the invitation
 * offered, what the bot actually holds, and what the operator expects. They are usually
 * the same and they are not the same fact, and a page that showed one of them as all
 * three would be answering a question by assuming it.
 */
function invitationsSection(
  profile: BotOnboardingProfile,
  invitations: readonly BotGroupInvitation[],
  csrf: string,
): SafeHtml {
  const expected = profile.expectedGroupRole;
  const pending = invitations.filter((i) => i.state === 'pending').length;
  const joined = invitations.filter((g) => g.state === 'joined');
  const mismatch = joined.some((g) => g.joinedRole !== expected);

  const one = (g: BotGroupInvitation): SafeHtml =>
    row({
      id: `invitation-${String(g.groupId)}`,
      label: g.groupName,
      hint: html`Group ${g.groupId}, invited by ${g.inviterName} as ${g.invitedAsRole}, received
      ${fmtDate(g.receivedAt)}${g.state === 'joined'
        ? html`, joined as <strong>${g.joinedRole ?? 'unknown'}</strong>${g.joinedAt
              ? html`, membership live ${fmtDate(g.joinedAt)}`
              : ', membership still settling'}`
        : ''}.`,
      free: true,
      control:
        g.state === 'pending'
          ? actionForm({
              action: '/ai/onboarding',
              csrf,
              label: 'Join the group',
              tone: 'primary',
              fields: { action: 'join-group', profileId: g.botProfileId, groupId: g.groupId },
            })
          : tag('joined'),
    });

  return section({
    title: '3. Group invitations',
    id: 'invitations',
    scope: 'bot',
    botName: profile.displayName,
    purpose: 'The invitations this bot received. An invitation waits here until you press Join; this panel joins none by itself. Joining puts the bot in the group with the role the invitation carries. It does not change the role of anybody, and it switches no recording and no ability on.',
    ...(pending > 0 ? { aside: tag(`${String(pending)} waiting for you`, 'warn') } : {}),
    rows:
      invitations.length === 0
        ? [
            row({
              id: 'invitation-none',
              label: 'No invitation yet',
              hint: 'Once the bot is your contact, invite it into the group from your SimpleX app. The invitation then appears here.',
            }),
          ]
        : [
            html`<div data-invitation-panel>${invitations.map(one)}</div>`,
            joined.length > 0
              ? row({
                  id: 'role-held',
                  label: 'The role it holds',
                  hint: html`${mismatch
                    ? ''
                    : html`The role held matches the <strong>${expected}</strong> role you expect. `}It is
                  not verified either way: the role shown is the one SimpleX reported when the bot joined, and
                  this panel does not check it again or enforce it. A role is changed in your SimpleX app.`,
                  ...(mismatch
                    ? { warn: html`The role held is not the <strong>${expected}</strong> role you expect.` }
                    : {}),
                })
              : null,
            joined.length > 0
              ? row({
                  id: 'after-joining',
                  label: 'After it joined',
                  hint: 'Which bot records a room, and what a bot can do there, is decided on other pages.',
                  control: html`${textLink('/publishing/archive/rooms', 'Rooms and bots')}
                  ${textLink('/abilities', 'Abilities')}`,
                })
              : null,
          ],
  });
}

/* ── One bot: its name, its words, its picture ─────────────────────────── */

/**
 * The record's own settings: one form, saved whole, exactly as the edit form always was.
 *
 * The wake word and the base character are deliberately NOT here: this save writes neither
 * the per-bot wake word nor a personality column, and a field that looks saved and is not
 * is the recurring defect on this form. The section says where each of them is saved.
 */
function nameSection(profile: BotOnboardingProfile, csrf: string): SafeHtml {
  const d = defaults();
  const bot = `?bot=${String(profile.id)}`;
  return section({
    title: 'Name and start',
    id: 'name',
    scope: 'bot',
    botName: profile.displayName,
    purpose: html`What it is called in SimpleX, and whether the service runs it. Its wake word is saved under
      <a href="/conversation/addressing${bot}">Addressing</a> and its character under
      <a href="/character/personality${bot}">Personality</a>; nothing here changes either.`,
    form: {
      action: '/ai/onboarding',
      csrf,
      hidden: { action: 'update-profile', profileId: profile.id, ...carried(profile) },
    },
    rows: [
      row({
        label: 'Bot name',
        hint: 'The name members see in SimpleX. A changed name reaches SimpleX when the service next starts. If this is the bot named in the environment of the service (BOT_DISPLAY_NAME), change it there as well: the service refuses to start rather than rename a bot in front of its group.',
        control: textControl('displayName', profile.displayName, { required: true, maxlength: 80, autocomplete: 'off' }),
      }),
      row({
        label: 'Internal key',
        hint: 'The short name its record and the record of changes are filed under. Members never see it. 2 to 63 lower-case letters, digits and hyphens.',
        control: textControl('slug', profile.slug, {
          required: true,
          minlength: 2,
          maxlength: 63,
          pattern: SLUG_PATTERN,
          title: SLUG_TITLE,
          autocomplete: 'off',
        }),
      }),
      row({
        label: 'Start it with the service',
        hint: 'On: the service starts this bot whenever it starts. Off: the bot is paused, kept here and not started. Either way the change takes effect at the next restart of the service.',
        control: field.toggle('enabled', profile.enabled, { value: 'true', def: d.enabled }),
      }),
      row({
        label: 'Role you expect it to hold in a group',
        hint: 'The role you mean to give it in SimpleX. Under Group invitations the page shows the role it really holds beside this one. It grants and changes nothing.',
        control: field.select('expectedGroupRole', profile.expectedGroupRole, GROUP_ROLES, { def: d.expectedGroupRole }),
      }),
    ],
  });
}

/**
 * What the bot says it is, in the operator's own words (CCB-S5-041, D-209).
 *
 * Its own button and not the save bar, on purpose: saving also writes the profile of the
 * running bot, and what that did (written, nothing to write, not running) is said in the
 * line the page shows afterwards. The save bar reloads the page and that line would be lost,
 * which is how a button comes to report a success it did not have (D-210).
 */
function wordsSection(profile: BotOnboardingProfile, csrf: string): SafeHtml {
  return section({
    title: 'What its profile says',
    id: 'profile',
    scope: 'bot',
    botName: profile.displayName,
    purpose: 'Two lines on its SimpleX profile, written by you and never by the model. Saving writes them to the profile of the running bot at once; if it is not running they are only stored, and the page says so.',
    form: {
      action: '/ai/onboarding',
      csrf,
      // `apply` was the value of the button. It is a field here as well, so the request is the
      // same one however the form is sent.
      hidden: { action: 'save-words', profileId: profile.id, apply: 'now' },
      save: 'Save and write to its profile',
      action_only: true,
    },
    rows: [
      row({
        label: 'Full name',
        hint: 'A longer name on its SimpleX profile, beside the bot name. Up to 200 characters. Empty means none.',
        control: field.text('fullName', profile.fullName ?? '', { maxlength: 200 }),
      }),
      row({
        label: 'Description',
        hint: 'What it is, in a sentence or two. Up to 160 characters, which is the limit of SimpleX: a longer text is refused, not cut, because a description that lost its last sentence would drop whatever you put at the end. Use a hyphen or a comma, no long dash. Empty means none.',
        control: field.area('shortDescr', profile.shortDescr ?? '', { rows: 3, maxlength: 160 }),
      }),
    ],
  });
}

/**
 * The picture this bot wears (CCB-S5-007, D-161).
 *
 * No picture of its own is not a fault: the bot then wears the one the deployment is set up
 * with, and neither state is styled as a problem.
 *
 * ── WHY THE CHOOSER IS A LABEL AND NOT A BARE FILE INPUT (CCB-S5-008) ────────
 *
 * It was a bare file input beside an Upload button, the file input read as a caption, the
 * thing that looked pressable was Upload, the script keeps Upload switched off until a file
 * is chosen, and a switched-off button looked exactly like a live one. So the chooser is
 * shaped like a button and is the white one, Upload is quiet until there is something to
 * upload, and the line beside them says what the state is.
 *
 * ── AND THE BUTTON INSTEAD OF "RESTART THE BOT" (CCB-S5-016) ─────────────────
 *
 * "Apply to the running bot" exists for what an upload cannot cover: the bot was not running
 * when the picture was uploaded, or the picture was taken away, or it should be sent again.
 */
function pictureSection(profile: BotOnboardingProfile, csrf: string): SafeHtml {
  const own = profile.avatarPath !== null;
  return section({
    title: 'Picture',
    id: 'picture',
    scope: 'bot',
    botName: profile.displayName,
    purpose: 'The picture members see beside its messages. Every bot can have its own.',
    rows: [
      html`<div data-avatar-panel>
        ${row({
          id: 'picture-now',
          label: 'Picture now',
          hint: own
            ? 'Its own picture. Taking it away puts the bot back on the deployment default, the picture the service is set up with.'
            : 'No picture was uploaded for this bot, so it wears the deployment default, the picture the service is set up with.',
          free: true,
          control: own
            ? html`<img
                  class="av bot-pic"
                  src="/ai/onboarding/${String(profile.id)}/avatar"
                  alt="The picture of ${profile.displayName}"
                />${actionForm({
                  action: `/ai/onboarding/${String(profile.id)}/avatar/clear`,
                  csrf,
                  label: 'Use the deployment default',
                })}`
            : tag('deployment default'),
        })}
        ${row({
          id: 'picture-upload',
          label: 'Upload a picture',
          hint: html`An image file of up to ${String(Math.round(ASSET_MAX_BYTES / (1024 * 1024)))} MB. It is re-encoded
            on the server; the database keeps where the file is and never the file. Uploading applies it to
            the running bot straight away; if the bot is not running, it is stored and applied when it next
            starts.<span class="bot-noscript"> Choosing a file needs scripts switched on in this browser.</span>`,
          free: true,
          control: html`<form
            method="post"
            action="/ai/onboarding/${String(profile.id)}/avatar"
            class="bot-up"
            data-image-upload
          >
            <input type="hidden" name="_csrf" value="${csrf}" />
            <input type="hidden" name="imageData" value="" />
            <label class="bt b1 bot-file">
              <span>Choose an image</span>
              <input type="file" accept="image/*" />
            </label>
            <button type="submit" class="bt b2">${symbolFor('Upload')}Upload</button>
            <span class="mut sm bot-up-s" data-image-upload-status>No image chosen yet. Choose one, then upload it.</span>
          </form>`,
        })}
        ${row({
          id: 'picture-apply',
          label: 'Send it to members again',
          hint: 'Puts the picture this bot should wear on its SimpleX profile and sends one short message to each of its groups, which is how members receive a new picture. No restart. For when the bot was not running at the upload.',
          control: actionForm({
            action: '/ai/onboarding',
            csrf,
            label: 'Apply to the running bot',
            fields: { action: 'apply-face', profileId: profile.id },
          }),
        })}
      </div>`,
    ],
  });
}

function endSection(profile: BotOnboardingProfile, csrf: string): SafeHtml {
  return section({
    title: 'Start over, or delete',
    id: 'end',
    scope: 'bot',
    botName: profile.displayName,
    purpose: 'Two steps that cannot be taken back from this panel. Neither touches SimpleX.',
    rows: [
      row({
        id: 'start-over',
        label: 'Start the connection over',
        hint: 'Puts the three steps back to the first and forgets the stored contact address. The SimpleX profile, its contacts and its groups stay as they are, and the requests and invitations listed above stay listed.',
        control: actionForm({
          action: '/ai/onboarding',
          csrf,
          label: 'Start over',
          fields: { action: 'reset-workflow', profileId: profile.id },
          confirm: {
            ask: `Start the connection of ${profile.displayName} over? The stored contact address is forgotten.`,
            yes: 'Yes, start it over',
            done: 'Started over',
          },
        }),
      }),
      row({
        id: 'delete',
        label: 'Delete this bot',
        hint: 'Removes this bot from the panel together with everything set for it alone: its own conversation settings, laws, abilities, channel mappings and room assignments. Its SimpleX profile, its memberships and the messages already recorded are not touched, and a running bot keeps running until the service is restarted.',
        control: actionForm({
          action: '/ai/onboarding',
          csrf,
          label: 'Delete this bot',
          tone: 'danger',
          fields: { action: 'delete-profile', profileId: profile.id },
          confirm: {
            ask: `Delete ${profile.displayName} and everything set for it alone? This cannot be undone here.`,
            yes: 'Yes, delete this bot',
            done: 'Deleted',
          },
        }),
      }),
    ],
  });
}

function detailsSection(profile: BotOnboardingProfile, hosted: HostedIdentity | null): SafeHtml {
  return section({
    title: 'On record',
    id: 'record',
    scope: 'bot',
    botName: profile.displayName,
    purpose: 'What this panel holds about the bot. Nothing here can be changed.',
    body: html`<div class="cb">
      ${factList([
        ['Number of this bot', String(profile.id)],
        ['Internal key', profile.slug],
        ['SimpleX user', hosted === null ? 'Known while the service runs it' : String(hosted.simplexUserId)],
        ['Created', fmtDate(profile.createdAt)],
        ['Last changed', fmtDate(profile.updatedAt)],
        ['SimpleX library it was created with', `${profile.sdkVersion}, types ${profile.sdkTypesVersion}`],
      ])}
    </div>`,
  });
}

/**
 * Apply a bot's configured face to the running bot, reporting which of four things happened.
 *
 * ── WHY IT RESOLVES THE IMAGE THE WAY BOOT DOES ──────────────────────────────
 *
 * Through `decideFaces`, the same pure function `startRuntimeHost` uses, rather than a second
 * reading of the same columns. That is what keeps "the face this bot wears" one answer: null
 * means the deployment default, an unreadable configured path is a FAULT that dresses nobody
 * (D-161), and both of those stay true here without being restated.
 *
 * ── AND WHY A RUNTIME THAT IS DOWN IS NOT AN ERROR ───────────────────────────
 *
 * The row is already written by the time this runs, and it is correct: it is the operator's
 * decision about what the bot wears. A stopped runtime means the live apply did not happen,
 * not that the upload failed, so it returns a different banner rather than throwing. Anything
 * else, including a fault reading the file, is a real error the operator has to see.
 */
/**
 * Like {@link applyFaceIfRunning}, but distinguishes a write that changed NOTHING (D-210).
 *
 * `applyBotFaceNow` has always returned `profileWritten`; nothing read it, so a no-op and a
 * real write produced the same banner. That is what made a button that did nothing look like a
 * button that worked.
 */
async function applyFaceIfRunningReporting(
  ctx: ViewContext,
  profileId: number,
): Promise<string> {
  const profile = (await listBotOnboardingProfiles(ctx.db)).find((p) => p.id === profileId);
  if (!profile) return 'words';
  const [outcome] = await decideFaces(
    [{ displayName: profile.displayName, avatarPath: profile.avatarPath }],
    {
      defaultImage: await loadAvatarDataUri(ctx.cfg.avatarPath),
      resolve: (relative) => resolveAssetPath(ctx.cfg.assetRoot, relative),
      load: loadAvatarDataUri,
    },
  );
  if (outcome?.source === 'fault') {
    throw new Error(outcome.fault ?? 'That bot has an avatar configured that cannot be read.');
  }
  try {
    const applied = await applyBotFaceNow(ctx.db, profileId, outcome?.image);
    return applied.profileWritten ? 'words-live' : 'words-nochange';
  } catch (err) {
    if (err instanceof RuntimeActionUnavailableError) {
      log.info(`Bot ${profileId}: words stored but not applied live: ${errorMessage(err)}`);
      return 'words';
    }
    throw err;
  }
}

async function applyFaceIfRunning(ctx: ViewContext, profileId: number): Promise<string> {
  const profile = (await listBotOnboardingProfiles(ctx.db)).find((p) => p.id === profileId);
  if (!profile) return 'avatar';

  const [outcome] = await decideFaces([{ displayName: profile.displayName, avatarPath: profile.avatarPath }], {
    defaultImage: await loadAvatarDataUri(ctx.cfg.avatarPath),
    resolve: (relative) => resolveAssetPath(ctx.cfg.assetRoot, relative),
    load: loadAvatarDataUri,
  });
  if (outcome?.source === 'fault') {
    // Configured and unreadable dresses nobody, here as at boot. Raised rather than
    // quietly falling back to the deployment's face, which would put somebody else's
    // picture on this bot and call it success.
    throw new Error(outcome.fault ?? 'That bot has an avatar configured that cannot be read.');
  }

  try {
    const applied = await applyBotFaceNow(ctx.db, profileId, outcome?.image);
    return applied.alreadyCurrent ? 'avatar-already' : 'avatar-live';
  } catch (err) {
    if (err instanceof RuntimeActionUnavailableError) {
      log.info(`Bot ${profileId}: face stored but not applied live: ${errorMessage(err)}`);
      return 'avatar';
    }
    throw err;
  }
}

/**
 * What actually happened, instead of "AI bot configuration saved" for all of it.
 *
 * Added with the make-primary action (CCB-S5-008), because that action's whole difficulty was
 * that operators reasonably expect it to start or stop something, and a success banner reading
 * "configuration saved" answers none of that. That action is gone (CCB-S5-019) and this is not:
 * the reasoning applies to every one of them. The mapping is from a fixed set to fixed strings:
 * the query parameter chooses a sentence and is never rendered, so a hand-edited URL cannot put
 * text on the page.
 */
function savedMessage(action: string): string {
  switch (action) {
    case 'create-profile':
      return 'The bot is created. If it is started with the service, it gets its SimpleX profile at the next start of the service.';
    case 'update-profile':
      return 'Saved.';
    case 'delete-profile':
      return 'The bot is deleted from this panel.';
    case 'reset-workflow':
      return 'The connection is back at its first step, and the stored contact address is forgotten.';
    case 'accept-contact':
      return 'Accepted. That person is now a direct contact of this bot.';
    case 'reject-contact':
      return 'Rejected. The sender was not told.';
    case 'join-group':
      return 'Joined. The role shown is the one SimpleX reported.';
    // What saving the two profile lines did, said by who notices it (CCB-S5-041, D-209, D-210).
    case 'words':
      return (
        'Saved here. The SimpleX profile of this bot was not changed, because the bot is not ' +
        'running. Save again once it runs to write the lines to its profile.'
      );
    case 'words-nochange':
      return 'Saved. Nothing was written to the SimpleX profile, because it already says exactly this.';
    case 'words-live':
      return 'Saved, and written to the SimpleX profile of the running bot.';
    case 'avatar':
      return (
        'The picture is stored, but the bot is not running, so it does not wear it yet. It is ' +
        'put on when the bot next starts, or press "Apply to the running bot" once it runs.'
      );
    case 'avatar-live':
      return (
        'Done. The running bot wears it now and its groups have been told, so members see the ' +
        'new picture without a restart.'
      );
    case 'avatar-already':
      return 'That is already the picture the bot wears, and its members already have it.';
    case 'avatar-cleared':
      return 'This bot is back to the picture the service is set up with.';
    case 'create-address':
      return 'The contact address is created. SimpleX returned the link shown below.';
    default:
      return 'Saved.';
  }
}

export function registerAiOnboarding(app: FastifyInstance, ctx: ViewContext): void {
  /**
   * The page. Two views of one address: `?new=1` is the wizard, anything else is the setup
   * of the bot being edited.
   *
   * WHICH bot: `?profile=` (what every form on this page returns with), then the bot the top
   * bar names for this session, then the first one. The same order every other page uses,
   * through the same resolver.
   */
  app.get<{
    Querystring: {
      saved?: string;
      error?: string;
      profile?: string;
      bot?: string;
      returnTo?: string;
      new?: string;
      displayName?: string;
      wakeWord?: string;
      slug?: string;
    };
  }>('/engine/bot-setup', async (req, reply) => {
    const profiles = await listBotOnboardingProfiles(ctx.db);
    const csrf = req.session?.csrfToken ?? '';
    const named = [req.query.profile, req.query.bot].find((v) => v !== undefined && /^[0-9]+$/.test(v));
    const selection = resolveSelectedBot(profiles, named, req.session?.selectedBotProfileId ?? null);
    const selected = profiles.find((p) => p.id === selection.selectedId) ?? profiles[0];
    const returnTo = safeReturnTo(req.query.returnTo);
    const creating = req.query.new === '1' || selected === undefined;
    const scripts = html`<script src="/assets/admin-setup-wizard.js" defer></script>
      <script src="/assets/admin-image-upload.js" defer></script>`;
    reply.type('text/html');

    if (creating) {
      // A refused creation comes back with the three names it was refused over, so the form
      // does not have to be typed again. Lengths are the fields' own; nothing here is trusted
      // beyond being text for an input's value.
      const input = defaults();
      input.displayName = text(req.query.displayName).slice(0, 80);
      input.wakeWord = text(req.query.wakeWord).slice(0, WAKE_WORD_MAX_CHARS);
      input.slug = text(req.query.slug).slice(0, 63);
      const cancel = returnTo !== '' ? returnTo : selected === undefined ? '/system/bots' : '/engine/bot-setup';
      return page({
        title: 'Add a bot',
        active: 'engine:bot-setup',
        csrfToken: csrf,
        head: scripts,
        body: addPage(
          botAdder(csrf, returnTo, input, cancel),
          req.query.error ? `${req.query.error} Nothing was stored. A character you had written has to be entered again.` : undefined,
        ),
      });
    }

    const [requests, invitations, overrides] = await Promise.all([
      listContactRequests(ctx.db, selected.id),
      listGroupInvitations(ctx.db, selected.id),
      listSettingOverridesForBot(ctx.db, selected.id),
    ]);
    const hosted = hostedIdentity(selected.id);
    const identity = botIdentity({
      avatarPath: selected.avatarPath,
      contactAddressLink: selected.contactAddressLink,
      overrides,
      shared: ctx.interaction.get(),
      displayName: selected.displayName,
    });

    return page({
      title: `Bot setup: ${selected.displayName}`,
      active: 'engine:bot-setup',
      csrfToken: csrf,
      head: scripts,
      botSwitcher: {
        bots: selection.bots,
        selectedId: selected.id,
        selectedName: selected.displayName,
        fromUrl: selection.fromUrl,
        returnTo: '/engine/bot-setup',
      },
      body: html`${pageHead('engine:bot-setup', {
        purpose:
          'Create a bot, step by step, and bring the one you are editing into a group: its contact address, its contact requests, its group invitations, its name and its picture.',
        add: addButton(botAdder(csrf, '')),
      })}
      ${req.query.error ? notice('warn', 'That did not work', req.query.error) : ''}
      ${req.query.saved ? notice('ok', savedMessage(req.query.saved)) : ''}
      <div class="sa">
        ${textLink('/system/bots', profiles.length === 1 ? 'All bots (1)' : `All bots (${String(profiles.length)})`)}
        <span class="mut">You are setting up ${selected.displayName}. Another bot is chosen in the bar at the top.</span>
      </div>
      ${statusSection(selected, hosted, identity)} ${addressSection(selected, csrf, hosted)}
      ${requestsSection(selected, requests, csrf)} ${invitationsSection(selected, invitations, csrf)}
      ${nameSection(selected, csrf)} ${wordsSection(selected, csrf)} ${pictureSection(selected, csrf)}
      ${endSection(selected, csrf)} ${detailsSection(selected, hosted)}${addScreen(botAdder(csrf, ''))}`,
    });
  });

  app.post('/ai/onboarding', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = text(body['action']);
    const actor = req.session?.username ?? 'unknown';
    let profileId: number | null = null;

    try {
      switch (action) {
        case 'create-profile':
          profileId = await createBotOnboardingProfile(ctx.db, formInput(body), actor);
          break;

        case 'update-profile':
          profileId = positiveInteger(body['profileId'], 'Bot profile ID', 0);
          await updateBotOnboardingProfile(ctx.db, profileId, formInput(body), actor);
          break;

        case 'reset-workflow':
          profileId = positiveInteger(body['profileId'], 'Bot profile ID', 0);
          await resetBotOnboardingWorkflow(ctx.db, profileId, actor);
          break;

        // The button that replaces "restart the bot" (CCB-S5-016). It applies whatever the
        // bot is CONFIGURED to wear, which for a bot with no upload is the deployment
        // default: "apply this bot's face" is one operation either way.
        // ── WHAT SHE SAYS SHE IS (CCB-S5-041, D-209) ──────────────────────
        //
        // HERE rather than on the access-policy page, and the distinction is the whole point:
        // `profile.id` there is a `cinderella_profiles` row and `profile.id` here is a
        // `cinderella_bot_profiles` row. Two identifiers with the same name, the same shape and
        // different meanings. Writing this form there would have stored one bot's words against
        // another bot's id and looked entirely plausible on the page.
        //
        // Trimmed, and empty means CLEAR: an operator who empties the box means "say nothing",
        // and NULL is what an untouched deployment holds, so the two states stay one state.
        case 'save-words': {
          profileId = positiveInteger(body['profileId'], 'Bot profile ID', 0);
          const full = text(body['fullName']).trim();
          const descr = text(body['shortDescr']).trim();
          await setBotProfileWords(
            ctx.db,
            profileId,
            { fullName: full === '' ? null : full, shortDescr: descr === '' ? null : descr },
            actor,
          );
          // ── TWO CHOICES, AND THE QUIET ONE IS THE DEFAULT ──────────────────
          //
          // A profile rides along with the next message, so the only way to DELIVER one now is
          // to send something - which is why apply-face works as it does. That cost is real and
          // it lands in every one of the bot's rooms, so it is a deliberate press rather than a
          // side effect of saving.
          //
          // But storing with no way to force it is the defect this page has shipped twice: a
          // control that saves and appears to do nothing. Hence both, named, with what each
          // costs stated on the page.
          if (text(body['apply']) === 'now') {
            const applied = await applyFaceIfRunningReporting(ctx, profileId);
            // A PATH THAT WROTE NOTHING SAYS SO (D-210). He pressed a button that reported
            // success and did nothing, and it took a query against two databases to find out.
            if (applied === 'words-nochange') {
              return reply.redirect(
                `/engine/bot-setup?saved=words-nochange` +
                  `&profile=${encodeURIComponent(String(profileId))}`,
              );
            }
            // A runtime that is down means nothing was DELIVERED, and the words are stored
            // either way - so this says so rather than reporting a success it did not have.
            return reply.redirect(
              `/engine/bot-setup?saved=${applied}` +
                `&profile=${encodeURIComponent(String(profileId))}`,
            );
          }
          return reply.redirect(
            `/engine/bot-setup?saved=words&profile=${encodeURIComponent(String(profileId))}`,
          );
        }

        case 'apply-face': {
          profileId = positiveInteger(body['profileId'], 'Bot profile ID', 0);
          const applied = await applyFaceIfRunning(ctx, profileId);
          // Pressed deliberately, so a runtime that is down is an ERROR here where it is
          // only a milder banner after an upload: the upload still stored something useful,
          // this did nothing at all.
          if (applied === 'avatar') {
            throw new Error(
              'The SimpleX runtime is not running, so nothing was applied. Start the bot ' +
                'and press this again.',
            );
          }
          return reply.redirect(
            `/engine/bot-setup?saved=${applied}&profile=${encodeURIComponent(String(profileId))}`,
          );
        }

        // Step three (CCB-S4-025). Same order again: the SDK call first, the database
        // write with its result in hand. The role recorded is the one the core reports
        // for the membership, not the one the invitation offered and not the one the
        // operator expects.
        case 'join-group': {
          profileId = positiveInteger(body['profileId'], 'Bot profile ID', 0);
          const groupId = positiveInteger(body['groupId'], 'Group ID', 0);
          const joined = await joinInvitedGroup(groupId, profileId);
          await recordJoinedGroup(ctx.db, profileId, groupId, { role: joined.role }, actor);
          break;
        }

        // Step two (CCB-S4-023). Same order as step one and for the same reason: the
        // SDK call first, the database write with its result in hand. A failed accept
        // leaves the request pending and the workflow where it was, so the operator can
        // try again rather than being told it worked.
        case 'accept-contact': {
          profileId = positiveInteger(body['profileId'], 'Bot profile ID', 0);
          const contactRequestId = positiveInteger(body['contactRequestId'], 'Contact request ID', 0);
          const contact = await acceptContactRequest(contactRequestId, profileId);
          await recordAcceptedContactRequest(ctx.db, profileId, contactRequestId, contact, actor);
          break;
        }

        case 'reject-contact': {
          profileId = positiveInteger(body['profileId'], 'Bot profile ID', 0);
          const contactRequestId = positiveInteger(body['contactRequestId'], 'Contact request ID', 0);
          await rejectContactRequest(contactRequestId, profileId);
          await recordRejectedContactRequest(ctx.db, profileId, contactRequestId, actor);
          break;
        }

        // The first onboarding step that actually does something (CCB-S4-022).
        //
        // The ORDER here is the honesty rule: the SimpleX call happens first and the
        // database write happens only with its result in hand. Any failure, including
        // "the runtime is not running" and "the core returned no link", leaves the
        // workflow state exactly where it was and lands on the page as an error. There
        // is no path that stores an intention.
        case 'create-address': {
          profileId = positiveInteger(body['profileId'], 'Bot profile ID', 0);
          // THE PRIMARY GUARD IS GONE (CCB-S5-007). It existed only because the action
          // could not target a bot, so the only way to be sure the address was created on
          // the right profile was to insist the right profile was the primary. That made
          // onboarding a second bot impossible, which is the thing this briefing is for.
          // `requireReadyBot` now answers the real question: is THIS bot hosted and ready.
          const address = await createOrShowBotAddress(profileId);
          await recordContactAddress(
            ctx.db,
            profileId,
            { link: address.link, simplexUserId: address.simplexUserId },
            actor,
          );
          break;
        }

        case 'delete-profile':
          await deleteBotOnboardingProfile(
            ctx.db,
            positiveInteger(body['profileId'], 'Bot profile ID', 0),
            actor,
          );
          break;

        default:
          throw new Error('Unknown Bot setup action.');
      }

      // ── CREATED FROM THE BOT PICKER: SELECT IT AND GO BACK (CCB-S5-036) ────
      //
      // The picker carries `returnTo`, so creating a bot from it lands back on the page the
      // operator started from WITH THE NEW BOT SELECTED. Otherwise he creates one and then
      // has to hunt for it in order to configure it, which is the whole reason the entry is
      // in the picker rather than only on this page.
      //
      // Same-site absolute paths only, and the same three refusals `safeReturn` makes in
      // select-bot.ts: a form field is untrusted whatever rendered it, and an open redirect
      // on an authenticated console takes a signed-in operator somewhere of another party's
      // choosing while everything still looks like the admin.
      const rawReturn = typeof body['returnTo'] === 'string' ? body['returnTo'] : '';
      const safeBack =
        rawReturn.startsWith('/') && !rawReturn.startsWith('//') && !rawReturn.includes('\\')
          ? rawReturn
          : '';
      if (action === 'create-profile' && profileId && safeBack !== '' && req.session) {
        try {
          await ctx.sessions.selectBot(req.session.sessionId, profileId);
        } catch (err) {
          // Not fatal: the bot exists either way, and landing him on the page he came from
          // with the old selection is better than an error over a convenience.
          log.warn(`Console: created bot ${String(profileId)} but could not select it: ${errorMessage(err)}`);
        }
        return reply.redirect(safeBack);
      }
      const selected = profileId ? `&profile=${encodeURIComponent(String(profileId))}` : '';
      return reply.redirect(`/engine/bot-setup?saved=${encodeURIComponent(action)}${selected}`);
    } catch (error) {
      // Back to where the form was: a refused creation returns to the wizard, and a refused
      // step returns to the bot it was pressed for, so the reason is read beside its cause.
      // A refused creation also carries the three names it was refused over, so they do not have
      // to be typed again. They are a bot's name, its wake word and its key: nothing personal.
      const kept = (['displayName', 'wakeWord', 'slug'] as const)
        .map((name) => `&${name}=${encodeURIComponent(text(body[name]).slice(0, 80))}`)
        .join('');
      const where =
        action === 'create-profile'
          ? `&new=1${kept}${safeReturnTo(body['returnTo']) !== '' ? `&returnTo=${encodeURIComponent(safeReturnTo(body['returnTo']))}` : ''}`
          : optionalPositiveInteger(body['profileId']) !== null && action !== 'delete-profile'
            ? `&profile=${String(optionalPositiveInteger(body['profileId']))}`
            : '';
      return reply.redirect(`/engine/bot-setup?error=${encodeURIComponent(failureText('a step of the bot setup', error))}${where}`);
    }
  });

  /* ── The bot avatar (CCB-S5-007, D-161) ──────────────────────────────────────
   *
   * THREE ROUTES OF ITS OWN, and not three more cases on the action switch above. The
   * upload needs a body limit large enough for an 8 MB file base64'd, and that limit has to
   * be on this route and no other: the recital's upload made the same call for the same
   * reason, and a console-wide limit this size is a gift to anybody who finds an
   * unauthenticated POST. The action switch handles small forms and stays small.
   *
   * The bytes arrive base64'd in an ordinary field rather than as multipart, and are stored
   * by `storeChapterImage`, which decodes, re-encodes through sharp and names the file from
   * its content hash. That is the part that makes an operator upload safe, it already exists,
   * and it is reused whole rather than copied: only the filename prefix differs.
   */

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/ai/onboarding/:id/avatar',
    {
      // Base64 inflates by a third, so the body has to hold more than the file limit.
      bodyLimit: Math.ceil(ASSET_MAX_BYTES * 1.4) + 4096,
    },
    async (req, reply) => {
      const actor = req.session?.username ?? 'unknown';
      const back = (query: string): string =>
        `/engine/bot-setup?${query}&profile=${encodeURIComponent(req.params.id)}`;
      try {
        const profileId = positiveInteger(req.params.id, 'Bot profile ID', 0);
        const encoded = text((req.body as Record<string, unknown> | null)?.['imageData']);
        if (!encoded) {
          return reply.redirect(
            back('error=' + encodeURIComponent('No file arrived. Choose one and try again.')),
          );
        }
        // 'bot-avatar' rather than 'chapter', so the asset root says what each file is for
        // and clearing one kind can never sweep up the other.
        const stored = await storeChapterImage(
          ctx.cfg.assetRoot,
          Buffer.from(encoded, 'base64'),
          'bot-avatar',
        );
        await setBotAvatarPath(ctx.db, profileId, stored.relativePath, actor);
        // ── APPLIED LIVE, AND THE ROW IS WRITTEN EITHER WAY (CCB-S5-016) ──
        //
        // The order matters and is the opposite of the create-address rule. There the SDK
        // call comes first because the workflow state must not advance on an intention;
        // here the ROW is the operator's decision about what this bot wears, and it is
        // correct whether or not the runtime happens to be up. So it is stored first, then
        // applied, and a runtime that is down costs the live apply rather than the upload.
        const applied = await applyFaceIfRunning(ctx, profileId);
        return reply.redirect(back(`saved=${applied}`));
      } catch (err) {
        // An AssetError is the operator's problem to see and fix (not an image, too big);
        // anything else is ours, and is logged as well as shown.
        if (!(err instanceof AssetError)) {
          log.error(`Bot avatar upload failed: ${errorMessage(err)}`);
        }
        return reply.redirect(back('error=' + encodeURIComponent(failureText('changing the picture of a bot', err))));
      }
    },
  );

  app.post<{ Params: { id: string } }>('/ai/onboarding/:id/avatar/clear', async (req, reply) => {
    const actor = req.session?.username ?? 'unknown';
    const back = (query: string): string =>
      `/engine/bot-setup?${query}&profile=${encodeURIComponent(req.params.id)}`;
    try {
      // The file goes with its last use, at the next clean-up (`removeUnusedAssets`).
      await setBotAvatarPath(
        ctx.db,
        positiveInteger(req.params.id, 'Bot profile ID', 0),
        null,
        actor,
      );
      // Applied live as well, so clearing is not a half-measure either: the bot goes back
      // to the deployment default in front of members rather than at some future restart.
      const applied = await applyFaceIfRunning(ctx, positiveInteger(req.params.id, 'Bot profile ID', 0));
      return reply.redirect(back(applied === 'avatar' ? 'saved=avatar-cleared' : `saved=${applied}`));
    } catch (err) {
      return reply.redirect(back('error=' + encodeURIComponent(failureText('changing the picture of a bot', err))));
    }
  });

  /** Serves a bot's avatar to the console, by BOT id and never by path. */
  app.get<{ Params: { id: string } }>('/ai/onboarding/:id/avatar', async (req, reply) => {
    const profileId = optionalPositiveInteger(req.params.id);
    const profile = (await listBotOnboardingProfiles(ctx.db)).find((p) => p.id === profileId);
    try {
      if (profile && !profile.avatarPath && ctx.cfg.avatarPath) {
        // One without a picture of its own wears the deployment's.
        const image = await loadAvatarDataUri(ctx.cfg.avatarPath);
        const at = image?.indexOf(',') ?? -1;
        if (image && at > 0) return await reply.type('image/jpeg').send(Buffer.from(image.slice(at + 1), 'base64'));
      }
      if (!profile?.avatarPath) return await reply.code(404).send('No avatar for that bot.');
      // Addressed by bot id, resolved through the guard, and never taken from a query
      // parameter: the same rule the media console follows (CCB-S3-013 §4).
      return await reply
        .type('image/jpeg')
        .send(
          (await import('node:fs')).createReadStream(
            resolveAssetPath(ctx.cfg.assetRoot, profile.avatarPath),
          ),
        );
    } catch (err) {
      // Configured and unreadable is a fault, not an absence (CCB-S3-023). The boot path
      // raises this to the dashboard; here it is enough that the console says so rather than
      // rendering a broken image and leaving the operator to guess.
      log.warn(`Bot avatar ${profile?.avatarPath ?? ctx.cfg.avatarPath} could not be served: ${errorMessage(err)}`);
      return reply.code(404).send('That image could not be read.');
    }
  });
}
