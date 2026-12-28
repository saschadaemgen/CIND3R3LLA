/**
 * Moderation, "Who may use her": the groups where she answers nobody, and the members she
 * does not answer. Before CCB-S6-035 this was AI Control, Access Control, at `/ai/profiles`.
 *
 * ── WHAT THIS PAGE HOLDS, AND WHAT IT IS NOT ─────────────────────────────────
 *
 * An ACCESS LIST (`cinderella_profiles`) is the operator's own record: a named set of groups,
 * the members he labelled in them, and the people he wrote down as responsible. It is NOT a
 * bot. A bot is a `cinderella_bot_profiles` row; the two tables share a word and nothing else,
 * and nothing links one to the other. So the bot in the top bar does not choose what this page
 * shows, and Bot setup does not create a list: this page does.
 *
 * ── WHAT ACTUALLY HAPPENS BECAUSE OF IT (read from `profiles/runtime-policy.ts`) ──
 *
 * Every group message is looked up by its SimpleX GROUP NUMBER ALONE, whichever bot heard it.
 * Three things stop her answering, and nothing else on this page changes what she does:
 *
 *   the list is switched off      she answers nobody in any of its groups
 *   the group is switched off     she answers nobody in that group
 *   the member's role is blocked  she does not answer that member in that group
 *
 * A group that is not listed is answered as usual. Recording is not touched, and neither are
 * `/publish` and `/unpublish`, which are handled before the interaction layer is asked.
 *
 * Every other role, the kind of a group, and the people responsible are STORED and written
 * into the decision that is kept for each message. Nothing reads them to decide anything. The
 * page says so beside each, because a label that reads like a permission and grants none is
 * the D-162 defect: this page said "runtime enforcement remains inactive" for months after
 * the three refusals above went live.
 *
 * It does not join SimpleX groups, accept invitation links, or let a member give her commands.
 */

import type { FastifyInstance } from 'fastify';
import {
  addCinderellaGroup,
  createCinderellaProfile,
  listCinderellaProfiles,
  setCinderellaGroupEnabled,
  setCinderellaProfileEnabled,
  upsertCinderellaGroupAuthority,
  upsertCinderellaProfileAuthority,
  type CinderellaGroup,
  type CinderellaGroupAuthority,
  type CinderellaGroupKind,
  type CinderellaGroupRole,
  type CinderellaProfile,
  type CinderellaProfileRole,
} from '../../profiles/service.js';
import { html, page, type SafeHtml } from '../html.js';
import { readFaces, type Faces } from '../panel/faces.js';
import type { ViewContext } from '../server.js';
import { captureRoomState } from '../../capture/room-service.js';
import { groupsOf, refuseLeftGroup, LEFT_HEADING, type GroupList } from '../panel/groups.js';
import { actionForm, field, notice, pageHead, row, section, table, tag, textLink, type SelectOption } from './ui.js';
import { failureText } from '../failure.js';

const PAGE = '/moderation/access';

function positiveId(value: unknown, label: string): number {
  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : Number.NaN;

  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }

  return parsed;
}

function optionalPositiveId(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;

  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function checked(value: unknown): boolean {
  return value === 'true' || value === '1' || value === 'on';
}

/** A long id, shortened for reading. The whole of it stays in the `title`. */
function fingerprint(value: string | number): string {
  const source = String(value);

  if (source.length <= 12) return source;
  return `${source.slice(0, 7)}...${source.slice(-4)}`;
}

/** A sentence written over several lines of source, as the one line it is on the page. */
function one(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/* ── The stored words, as a person reads them ──────────────────────────── */

/**
 * `blocked` first, because it is the one role that changes what she does, and it is what the
 * form is opened for. Every role the handler accepts is still offered.
 */
const GROUP_ROLES: readonly (readonly [CinderellaGroupRole, string])[] = [
  ['blocked', 'Blocked: she does not answer them'],
  ['member', 'Member'],
  ['team_member', 'Team member'],
  ['moderator', 'Moderator'],
  ['administrator', 'Administrator'],
  ['owner', 'Owner'],
  ['auditor', 'Auditor'],
];

const GROUP_ROLE_NAMES: Record<CinderellaGroupRole, string> = {
  blocked: 'Blocked',
  member: 'Member',
  team_member: 'Team member',
  moderator: 'Moderator',
  administrator: 'Administrator',
  owner: 'Owner',
  auditor: 'Auditor',
};

const PROFILE_ROLES: readonly (readonly [CinderellaProfileRole, string])[] = [
  ['owner', 'Owner'],
  ['administrator', 'Administrator'],
  ['auditor', 'Auditor'],
];

const KINDS: readonly (readonly [CinderellaGroupKind, string])[] = [
  ['member', "Members' group"],
  ['team', 'Team group'],
  ['test', 'Test group'],
];

function kindName(kind: CinderellaGroupKind): string {
  return KINDS.find(([value]) => value === kind)?.[1] ?? kind;
}

function profileRoleName(role: CinderellaProfileRole): string {
  return PROFILE_ROLES.find(([value]) => value === role)?.[1] ?? role;
}

/* ── A form that opens in its place ────────────────────────────────────── */

/**
 * A form for adding one thing, closed until it is wanted.
 *
 * A `<details>`, so it opens and posts with no script at all; the panel's script adds the
 * slide and this page's own adds the cursor. It is an ACTION and not a set of settings: no
 * `data-save`, its own button, and it stays out of the save bar.
 */
function addForm(o: {
  id: string;
  summary: string;
  csrf: string;
  hidden: Record<string, string | number>;
  rows: SafeHtml[];
  submit: string;
}): SafeHtml {
  return html`<details class="acf" data-dz data-access-form id="${o.id}">
    <summary class="rw">
      <span>${o.summary}</span>
      <svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>
    </summary>
    <div class="dzc">
      <div>
        <form method="post" action="/ai/profiles">
          <input type="hidden" name="_csrf" value="${o.csrf}" />
          ${Object.entries(o.hidden).map(
            ([name, value]) => html`<input type="hidden" name="${name}" value="${String(value)}" />`,
          )}
          ${o.rows}
          <div class="sa"><button type="submit" class="bt b1">${o.submit}</button></div>
        </form>
      </div>
    </div>
  </details>`;
}

/* ── One list ──────────────────────────────────────────────────────────── */

function listChooser(profiles: CinderellaProfile[], selected: CinderellaProfile): SafeHtml {
  return section({
    title: 'Access lists',
    id: 'lists',
    scope: 'all',
    purpose: one(`A list is a set of groups that can be switched off together. The page below shows
      one list at a time.`),
    rows: profiles.map((profile) =>
      row({
        label: profile.displayName,
        id: `list-${String(profile.id)}`,
        hint:
          profile.groups.length === 0
            ? 'No group yet, so it changes nothing.'
            : `${String(profile.groups.length)} group(s). ${
                profile.enabled ? 'She answers in them.' : 'Switched off: she answers nobody in them.'
              }`,
        control:
          profile.id === selected.id
            ? html`${tag('shown below', 'on')}`
            : html`${profile.enabled ? '' : tag('off', 'off')}<a
                  class="tb"
                  href="${PAGE}?profile=${String(profile.id)}"
                  data-access-list-item
                  >Show</a
                >`,
      }),
    ),
  });
}

function listSection(profile: CinderellaProfile, csrf: string): SafeHtml {
  const groups = profile.groups.length;
  return section({
    title: `List: ${profile.displayName}`,
    id: 'list',
    scope: 'all',
    purpose: one(`Holds for whichever bot hears a message in one of this list's groups. Its short key
      in the record of changes is "${profile.slug}".`),
    rows: [
      row({
        label: 'She answers in the groups of this list',
        id: 'list-state',
        hint: profile.enabled
          ? one(`On. Switch it off to make her answer nobody in all ${String(groups)} group(s) of this
              list at once. Recording goes on, and /publish and /unpublish still work.`)
          : one(`Off: she answers nobody in the ${String(groups)} group(s) of this list, whatever each
              group says below. Recording goes on, and /publish and /unpublish still work.`),
        control: html`${tag(profile.enabled ? 'On' : 'Off', profile.enabled ? 'on' : 'off')}${actionForm({
          action: '/ai/profiles',
          csrf,
          label: profile.enabled ? 'Switch off' : 'Switch on',
          fields: {
            action: 'toggle-profile',
            profileId: profile.id,
            returnProfileId: profile.id,
            enabled: profile.enabled ? 'false' : 'true',
          },
          ...(profile.enabled
            ? {
                confirm: {
                  ask: `Switch this list off? She will answer nobody in the ${String(groups)} group(s) of "${profile.displayName}".`,
                  yes: 'Yes, switch it off',
                  done: 'Switched off',
                },
              }
            : {}),
        })}`,
      }),
    ],
  });
}

/** The groups to choose from, one line per number: two bots can use one number for two groups. */
function numbersToChoose(list: GroupList, listed: ReadonlySet<number>, faces: Faces): SelectOption[] {
  const once = (groups: GroupList['current']): [string, string][] => {
    const byNumber = new Map<number, string[]>();
    for (const g of groups) byNumber.set(g.groupId, [...(byNumber.get(g.groupId) ?? []), g.label]);
    return [...byNumber].map(([id, labels]) => [String(id), [...new Set(labels)].join(' or ')]);
  };
  return [
    ['', 'Choose a group'],
    ...once(list.current).map(([id, label]): SelectOption =>
      listed.has(Number(id))
        ? [id, `${label}, listed already`, { disabled: true }]
        : [id, label, { face: faces.mark([Number(id)], label) }],
    ),
    ...once(list.left).map(([id, label]): SelectOption => [id, label, { group: LEFT_HEADING, disabled: true }]),
  ];
}

function groupsSection(profile: CinderellaProfile, csrf: string, list: GroupList, listed: ReadonlySet<number>, faces: Faces): SafeHtml {
  return section({
    title: 'Groups',
    id: 'groups',
    scope: 'all',
    purpose: html`A group listed here can be switched off, and a member in it can be blocked. She
      answers in a group that is not listed as usual. A group is found by its SimpleX number alone,
      whichever bot hears the message. Each bot's own SimpleX profile hands out these numbers, so
      with more than one bot the same number can mean two different groups, and this page cannot tell
      them apart. The numbers stand on
      <a href="/publishing/archive/rooms">Rooms and bots</a>.`,
    rows:
      profile.groups.length === 0
        ? [
            row({
              label: 'No group in this list yet',
              id: 'groups-none',
              hint: 'Until a group is added, this list changes nothing: she answers everywhere.',
            }),
          ]
        : [],
    body: addForm({
      id: 'add-group',
      summary: 'Add a group',
      csrf,
      hidden: { action: 'add-group', profileId: profile.id, returnProfileId: profile.id },
      submit: 'Add group',
      rows: [
        row({
          label: 'Group',
          id: 'add-group-number',
          hint: list.known
            ? 'The groups her bots are in, with the number each is known by. A group can stand in one list only.'
            : 'She is not running, so her groups could not be read. Give the number the bot knows the group by. A group can stand in one list only.',
          control: list.known
            ? field.select('simplexGroupId', '', numbersToChoose(list, listed, faces), { required: true })
            : field.text('simplexGroupId', '', { type: 'number', required: true }),
        }),
        row({
          label: 'Name of the group on this page',
          id: 'add-group-name',
          hint: 'For you to read here. It is not sent anywhere and need not be the real name.',
          control: field.text('localDisplayName', '', { maxlength: 120, required: true }),
        }),
        row({
          label: 'Kind of group',
          id: 'add-group-kind',
          hint: 'Kept as a record. It changes nothing she does today. A list can hold one team group.',
          control: field.select('kind', 'member', KINDS),
        }),
      ],
    }),
  });
}

function memberRow(
  profile: CinderellaProfile,
  group: CinderellaGroup,
  member: CinderellaGroupAuthority,
  csrf: string,
): SafeHtml {
  const blocked = member.role === 'blocked';
  // The same request the form below sends, with the member already filled in: the handler
  // writes the role for this member id in this group, which is both blocking and unblocking.
  const change = actionForm({
    action: '/ai/profiles',
    csrf,
    label: blocked ? 'Unblock' : 'Block',
    small: true,
    fields: {
      action: 'set-group-authority',
      groupId: group.id,
      returnProfileId: profile.id,
      simplexMemberId: member.simplexMemberId,
      displayLabel: member.displayLabel,
      role: blocked ? 'member' : 'blocked',
    },
    ...(blocked
      ? {}
      : {
          confirm: {
            ask: `Block ${member.displayLabel}? She will stop answering them in "${group.localDisplayName}".`,
            yes: 'Yes, block them',
            done: 'Blocked',
          },
        }),
  });

  return html`<tr>
    <td>${member.displayLabel}</td>
    <td><code title="${member.simplexMemberId}">${fingerprint(member.simplexMemberId)}</code></td>
    <td>
      ${tag(GROUP_ROLE_NAMES[member.role] ?? member.role, blocked && member.enabled ? 'on' : 'plain')}
      ${member.enabled ? '' : tag('not in force', 'off')}
    </td>
    <td>${change}</td>
  </tr>`;
}

function groupSection(profile: CinderellaProfile, group: CinderellaGroup, csrf: string, faces: Faces): SafeHtml {
  const blocked = group.authorities.filter((m) => m.role === 'blocked' && m.enabled).length;
  const formId = `add-member-${String(group.id)}`;

  return section({
    title: `Group: ${group.localDisplayName}`,
    id: `group-${String(group.id)}`,
    face: faces.group([group.simplexGroupId], group.localDisplayName),
    scope: `SimpleX group ${String(group.simplexGroupId)}, all bots`,
    purpose: `${kindName(group.kind)}. ${String(group.authorities.length)} member(s) written down, ${String(blocked)} blocked.`,
    rows: [
      row({
        label: 'She answers in this group',
        id: `group-${String(group.id)}-state`,
        hint: group.enabled
          ? profile.enabled
            ? 'On. Switch it off to make her answer nobody in this group.'
            : 'On, but the whole list is switched off above, so she answers nobody here either.'
          : 'Off: she answers nobody in this group. Recording goes on, and /publish and /unpublish still work.',
        control: html`${tag(group.enabled ? 'On' : 'Off', group.enabled ? 'on' : 'off')}${actionForm({
          action: '/ai/profiles',
          csrf,
          label: group.enabled ? 'Switch off' : 'Switch on',
          fields: {
            action: 'toggle-group',
            groupId: group.id,
            returnProfileId: profile.id,
            enabled: group.enabled ? 'false' : 'true',
          },
          ...(group.enabled
            ? {
                confirm: {
                  ask: `Switch her off here? She will answer nobody in "${group.localDisplayName}".`,
                  yes: 'Yes, switch her off',
                  done: 'Switched off',
                },
              }
            : {}),
        })}`,
      }),
    ],
    body: html`${group.authorities.length === 0
      ? html`<div class="cb"><p class="mut">No member of this group is written down. She answers everybody in it.</p></div>`
      : html`${table(
            ['Member', 'Member id', 'Role', ''],
            group.authorities.map((member) => memberRow(profile, group, member, csrf)),
            520,
          )}
          <div class="cb">
            <p class="mut">
              Only "Blocked" changes what she does: she does not answer that member in this group. Every
              other role is kept as a record.
            </p>
          </div>`}
    ${addForm({
      id: formId,
      summary: 'Block or write down a member',
      csrf,
      hidden: { action: 'set-group-authority', groupId: group.id, returnProfileId: profile.id },
      submit: 'Save member',
      rows: [
        row({
          label: 'Member id',
          id: `${formId}-id`,
          hint: html`The long id SimpleX gives the member in this group; a member has another one in
            every group. It stands beside the name in the
            <a href="/moderation/log#violations">Log</a>, once the member has been counted there.
            Saving an id that is already written down changes that entry.`,
          control: field.text('simplexMemberId', '', { maxlength: 240, required: true, mono: true }),
        }),
        row({
          label: 'Name of the member on this page',
          id: `${formId}-name`,
          hint: 'For you to read here. It is not sent anywhere.',
          control: field.text('displayLabel', '', { maxlength: 120, required: true }),
        }),
        row({
          label: 'Role',
          id: `${formId}-role`,
          hint: 'Blocked: she does not answer this member in this group. Every other role is kept as a record and changes nothing she does today.',
          control: field.select('role', 'blocked', GROUP_ROLES),
        }),
      ],
    })}`,
  });
}

function responsibleSection(profile: CinderellaProfile, csrf: string): SafeHtml {
  return section({
    title: 'People responsible for this list',
    id: 'responsible',
    scope: 'all',
    purpose: one(`SimpleX identities written down as owner, administrator or auditor of this list. A
      record for you: nothing she does reads it today, and it gives nobody a way to command her.`),
    body: html`${profile.authorities.length === 0
      ? html`<div class="cb"><p class="mut">Nobody is written down.</p></div>`
      : table(
          ['Name', 'Identity', 'Role'],
          profile.authorities.map(
            (person) => html`<tr>
              <td>${person.displayLabel}</td>
              <td class="mut">
                ${person.identityType === 'user' ? 'SimpleX user' : 'SimpleX contact'}
                ${fingerprint(person.simplexId)}
              </td>
              <td>${tag(profileRoleName(person.role))} ${person.enabled ? '' : tag('not in force', 'off')}</td>
            </tr>`,
          ),
          420,
        )}
    ${addForm({
      id: 'add-person',
      summary: 'Write down a person',
      csrf,
      hidden: { action: 'set-profile-authority', profileId: profile.id, returnProfileId: profile.id },
      submit: 'Save person',
      rows: [
        row({
          label: 'Name of the person on this page',
          id: 'add-person-name',
          hint: 'For you to read here. It is not sent anywhere.',
          control: field.text('displayLabel', '', { maxlength: 120, required: true }),
        }),
        row({
          label: 'Kind of identity',
          id: 'add-person-kind',
          hint: 'Whether the number below is a SimpleX user of this installation or one of its contacts.',
          control: field.select('identityType', 'user', [
            ['user', 'SimpleX user'],
            ['contact', 'SimpleX contact'],
          ]),
        }),
        row({
          label: 'SimpleX number',
          id: 'add-person-number',
          hint: 'The number SimpleX knows the user or the contact by. Saving a number that is already written down changes that entry.',
          control: field.text('simplexId', '', { type: 'number', required: true }),
        }),
        row({
          label: 'Role',
          id: 'add-person-role',
          hint: 'A list can have one owner.',
          control: field.select('role', 'owner', PROFILE_ROLES),
        }),
      ],
    })}`,
  });
}

function newListSection(csrf: string, first: boolean): SafeHtml {
  return section({
    title: first ? 'Make the first access list' : 'New access list',
    id: 'new-list',
    scope: 'all',
    purpose: one(`A list by itself changes nothing. It is the place a group is added to, and what is
      switched off or blocked afterwards is what counts.`),
    form: {
      action: '/ai/profiles',
      csrf,
      hidden: { action: 'create-profile' },
      save: 'Create list',
      action_only: true,
    },
    rows: [
      row({
        label: 'Name of the list',
        id: 'new-list-name',
        hint: 'For you to read here, up to 80 characters.',
        control: field.text('displayName', '', { maxlength: 80, required: true }),
      }),
      row({
        label: 'Short key',
        id: 'new-list-key',
        hint: 'Names the list in the record of changes. 2 to 63 small letters, digits or hyphens, starting with a letter or a digit. It cannot be changed afterwards.',
        control: field.text('slug', '', { maxlength: 63, required: true, placeholder: 'main-groups', mono: true }),
      }),
    ],
  });
}

function limitsSection(): SafeHtml {
  return section({
    title: 'What this page does not do',
    id: 'limits',
    scope: 'all',
    purpose: 'So that nothing here is taken for more than it is.',
    rows: [
      row({
        label: 'It does not choose her abilities',
        id: 'limits-abilities',
        wideText: true,
        hint: 'Which abilities a bot has is switched per bot, and holds for everybody she answers.',
        control: textLink('/abilities', 'All abilities'),
      }),
      row({
        label: 'It joins no group and stores no invitation link',
        id: 'limits-join',
        wideText: true,
        hint: 'A group is written down here by its number after a bot is already in it.',
      }),
      row({
        label: 'No role lets a member command her',
        id: 'limits-commands',
        wideText: true,
        hint: 'No role on this page lets a member change her settings or give her orders through the chat.',
      }),
      row({
        label: 'It is not the moderation ladder',
        id: 'limits-rules',
        wideText: true,
        hint: 'Blocking here is your own decision about one member, and it only stops her answering them. What follows by itself from repeated violations is on Rules.',
        control: textLink('/moderation/rules', 'Rules'),
      }),
    ],
  });
}

const SAVED: Record<string, string> = {
  'create-profile': 'The list was created. Add a group to it next.',
  'toggle-profile': 'Done. It holds from the next message on.',
  'add-group': 'The group was added. She goes on answering in it until it is switched off or a member is blocked.',
  'toggle-group': 'Done. It holds from the next message on.',
  'set-profile-authority': 'The person was written down.',
  'set-group-authority': 'The member was saved. It holds from the next message on.',
};

/** The section a request acted on, so the page that comes back opens there. */
const SECTION_OF: Record<string, string> = {
  'toggle-profile': '#list',
  'add-group': '#groups',
  'set-profile-authority': '#responsible',
};

export function registerAiProfiles(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { profile?: string; saved?: string; error?: string } }>(PAGE, async (req, reply) => {
    const profiles = await listCinderellaProfiles(ctx.db);
    const csrf = req.session?.csrfToken ?? '';
    const requestedProfileId = optionalPositiveId(req.query.profile);
    const selected = profiles.find((profile) => profile.id === requestedProfileId) ?? profiles[0] ?? null;

    const faces = await readFaces(ctx.db);
    const said = req.query.error
      ? notice('warn', 'Not saved', req.query.error)
      : req.query.saved
        ? notice('ok', 'Saved', SAVED[req.query.saved] ?? '')
        : html``;

    const body =
      selected === null
        ? html`${notice(
            'plain',
            'There is no access list yet',
            one(`So she answers in every group she is in, and answers every member. To switch her off
              in one group or to block a member, make a list below, then add the group to it.`),
          )}${newListSection(csrf, true)}`
        : html`${profiles.length > 1 ? listChooser(profiles, selected) : ''}${listSection(selected, csrf)}${groupsSection(selected, csrf, await groupsOf(ctx.db, null), new Set(profiles.flatMap((p) => p.groups.map((g) => g.simplexGroupId))), faces)}${selected.groups.map((group) => groupSection(selected, group, csrf, faces))}${responsibleSection(
            selected,
            csrf,
          )}${newListSection(csrf, false)}`;

    reply.type('text/html');

    return page({
      title: 'Who may use her',
      active: 'moderation:access',
      csrfToken: csrf,
      head: html`<script src="/assets/admin-access-control.js" defer></script>`,
      body: html`${pageHead('moderation:access', {
        purpose: 'Groups where she answers nobody, and members she does not answer. Everywhere else she answers as usual.',
      })}${said}${body}${limitsSection()}`,
    });
  });

  app.post('/ai/profiles', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = text(body['action']);
    const actor = req.session?.username ?? 'unknown';
    let returnProfileId = optionalPositiveId(body['returnProfileId']);
    let hash = SECTION_OF[action] ?? '';

    try {
      switch (action) {
        case 'create-profile':
          // The new list is the one the page comes back to: it is what the operator made.
          returnProfileId = await createCinderellaProfile(
            ctx.db,
            {
              slug: text(body['slug']),
              displayName: text(body['displayName']),
            },
            actor,
          );
          break;

        case 'toggle-profile':
          await setCinderellaProfileEnabled(
            ctx.db,
            positiveId(body['profileId'], 'Profile ID'),
            checked(body['enabled']),
            actor,
          );
          break;

        case 'add-group': {
          const gone = refuseLeftGroup(captureRoomState().rooms, null, positiveId(body['simplexGroupId'], 'SimpleX group ID'));
          if (gone !== null) throw new Error(gone);
          await addCinderellaGroup(
            ctx.db,
            {
              profileId: positiveId(body['profileId'], 'Profile ID'),
              simplexGroupId: positiveId(body['simplexGroupId'], 'SimpleX group ID'),
              localDisplayName: text(body['localDisplayName']),
              kind: text(body['kind']) as 'team' | 'member' | 'test',
            },
            actor,
          );
          break;
        }

        case 'toggle-group':
          await setCinderellaGroupEnabled(
            ctx.db,
            positiveId(body['groupId'], 'Group ID'),
            checked(body['enabled']),
            actor,
          );
          hash = `#group-${String(positiveId(body['groupId'], 'Group ID'))}`;
          break;

        case 'set-profile-authority':
          await upsertCinderellaProfileAuthority(
            ctx.db,
            {
              profileId: positiveId(body['profileId'], 'Profile ID'),
              identityType: text(body['identityType']) as 'user' | 'contact',
              simplexId: positiveId(body['simplexId'], 'SimpleX identity ID'),
              displayLabel: text(body['displayLabel']),
              role: text(body['role']) as CinderellaProfileRole,
            },
            actor,
          );
          break;

        case 'set-group-authority':
          await upsertCinderellaGroupAuthority(
            ctx.db,
            {
              groupId: positiveId(body['groupId'], 'Group ID'),
              simplexMemberId: text(body['simplexMemberId']),
              displayLabel: text(body['displayLabel']),
              role: text(body['role']) as CinderellaGroupRole,
            },
            actor,
          );
          hash = `#group-${String(positiveId(body['groupId'], 'Group ID'))}`;
          break;

        default:
          throw new Error('Unknown profile or group action.');
      }

      const list = returnProfileId !== null ? `&profile=${String(returnProfileId)}` : '';
      return reply.redirect(`${PAGE}?saved=${encodeURIComponent(action)}${list}${hash}`);
    } catch (error) {
      const list = returnProfileId !== null ? `&profile=${String(returnProfileId)}` : '';
      return reply.redirect(`${PAGE}?error=${encodeURIComponent(failureText('saving who may do what', error))}${list}`);
    }
  });
}
