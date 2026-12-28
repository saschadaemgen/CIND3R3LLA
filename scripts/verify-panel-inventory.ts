/**
 * No setting was lost when the Admin Panel was rebuilt (CCB-S6-035, D-300).
 *
 * ── WHAT IS COMPARED ─────────────────────────────────────────────────────────
 *
 * `scripts/fixtures/panel-inventory-before.json` is the panel as it was the commit before the
 * rebuild: every page, every form with every field, every address a form or a page script
 * sends to. This walks the panel as it is NOW, the same way, and requires of it:
 *
 *   1. every address something could be sent to still exists (the route table);
 *   2. every form of before is still offered: the same address, the same kind of request
 *      (`section=...`), and EVERY field it had, on some page an operator can reach;
 *   3. every choice a select offered is still offered;
 *   4. a switch is still a switch, a text still a text;
 *   5. every request a page script makes is still made.
 *
 * What is NOT compared, on purpose: the words. Names were rewritten into plain language, and
 * that is the order. A setting is identified by where it is sent and under which name, which
 * is what decides what it changes.
 *
 * ── THE EXCEPTIONS ARE THE REPORT ────────────────────────────────────────────
 *
 * Anything that differs is listed in `EXCEPTIONS` with its reason, and an exception that no
 * longer applies FAILS, so the list cannot outlive what it excuses.
 *
 * The positive control: a field is removed from the walked panel in memory and the comparison
 * must go red on exactly that field. A comparison that cannot fail proves nothing.
 *
 *   npx tsx scripts/verify-panel-inventory.ts
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { takeInventory } from './panel-inventory.js';
import type { FormEntry, Inventory } from './lib/panel-crawl.js';
import { legacyTarget } from '../src/web/panel/structure.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

/**
 * What differs from before, and why. `kind`:
 *  - `field`: a field of a form that is no longer sent under that name;
 *  - `form`: a whole form (address plus kind of request) that is no longer offered;
 *  - `route`: an address that no longer exists;
 *  - `option`: a choice of a select that is no longer offered.
 */
const SWITCH = 'It was a button carrying "on" or "off" as a hidden value; it is a switch now, saved with the bar. Same address, same field, same values.';

const ROUTE_SWITCH = 'Ordered (CCB-S6-049, D-313): a channel goes into a group by one switch, which sends to /bridge/switch and makes the connection or switches it on and off. The rhythm that this form took is set under Details, at /bridge/mappings/:id/cadence with the same fields.';

const ALL_BOTS = 'Everything in this section holds for all bots, and the section says so. The form used to send the bot being edited along, and the handler dropped it: a bot has no value of its own for any of these.';
const STATE = 'Offered in a state the preview is not in: a rhythm that is set, a track with a cover, a video that was built. The form is on the page of the track or of the assignment (src/web/views/music.ts).';

const UNREAD = 'Point 16, no control without a working function behind it: this is stored with the bot and read by nothing. The control is gone and the stored value is sent back as it is, so no save changes it.';
const UNREAD_BOT_SETTINGS = ['create-profile', 'update-profile'].flatMap((action) => [
  ...['allowFiles', 'autoAcceptContacts', 'persistentChangesEnabled', 'remoteCommandsEnabled', 'roleVerificationRequired'].map((n) => ({
    kind: 'type' as const,
    what: `POST /ai/onboarding [action=${action}] ${n}`,
    why: UNREAD,
  })),
  ...['groupInvitationMode=manual', 'groupInvitationMode=automatic', 'groupInvitationMode=approved_contacts', 'groupInvitationMode=approved_groups', 'policyActivationMode=manual', 'policyActivationMode=automatic_after_verification'].map((n) => ({
    kind: 'option' as const,
    what: `POST /ai/onboarding [action=${action}] ${n}`,
    why: UNREAD,
  })),
]);

export const EXCEPTIONS: { kind: 'field' | 'form' | 'route' | 'option' | 'type'; what: string; why: string }[] = [
  { kind: 'field', what: 'POST /interaction [section=followup] followUpSeconds', why: 'Ordered (CCB-S6-050, D-315): it stands under Addressing, "How a conversation goes on", and is one bot\'s own now (section=going-on, same name).' },
  { kind: 'field', what: 'POST /interaction [section=replies] replyMode', why: 'Ordered (CCB-S6-050, D-315): "Answer as a reply" is a switch, answerAsReply. Off, the switch for the name in front decides between the two others.' },
  ...['consent', 'followup', 'language', 'memory', 'replies', 'reset'].map((x) => ({ kind: 'field' as const, what: `POST /interaction [section=${x}] botProfileId`, why: ALL_BOTS })),
  { kind: 'field', what: 'POST /interaction [section=archive] cat:bridge', why: 'It stood in two places. It stands in one now, under Publishing, Announcements block ("In streams that show every group"). Saving this section leaves it alone.' },
  ...UNREAD_BOT_SETTINGS,
  { kind: 'type', what: 'POST /plugins/:id/toggle enabled', why: SWITCH },
  { kind: 'form', what: 'POST /security [section=argon2]', why: 'Point 16, no control without a working function behind it: nothing reads these three numbers. The password is hashed by scripts/hash-password.ts with its own cost, and checking it reads the cost from the hash. Security says so in one line. The handler and the stored values stay.' },
  { kind: 'route', what: 'script: POST /music/assignments/:id/onrequest {} (admin-music.js)', why: STATE },
  { kind: 'route', what: 'script: POST /music/tracks/:id/encode {} (admin-music.js)', why: STATE },
  { kind: 'route', what: 'script: POST /music/tracks/:id/encode/delete {} (admin-music.js)', why: STATE },
  { kind: 'type', what: 'POST /approvals/groups/:id needsApproval', why: SWITCH },
  { kind: 'type', what: 'POST /bridge/in-stream value', why: SWITCH },
  ...['POST /bridge/mappings/create', 'POST /bridge/mappings/:id/toggle'].flatMap((what) => (['route', 'form'] as const).map((kind) => ({ kind, what, why: ROUTE_SWITCH }))),
  { kind: 'form', what: 'POST /bridge/connect', why: 'Joining by a link is "Add a channel" now, and sends to /bridge/add with the link and the groups its posts go into. The old address still takes a link.' },
  { kind: 'type', what: 'POST /bridge/publication/publish publish', why: SWITCH },
  { kind: 'type', what: 'POST /bridge/publication/anonymise anonymise', why: 'It was a button; it is a choice of two now, "With its name" and "Without its name". Same address, field and values.' },
  { kind: 'type', what: 'POST /bridge/mappings/:id/delete confirm', why: 'The tick box before removing is a question now, which appears when the button is pressed. The handler still refuses without the field.' },
  ...['/embeds/:id/delete', '/music/playlists/:id/delete', '/music/tracks/:id/delete'].map((x) => ({
    kind: 'field' as const,
    what: `POST ${x} confirm`,
    why: 'The box to tick is a question in the place of the button (CCB-S6-047, D-312), and the answer sends confirmed=yes. The handler refuses without it and still accepts the old field.',
  })),
  { kind: 'form', what: 'GET /abilities/channel-bridge', why: 'The filter of the log stood on an address that showed another page, so filtering never showed the list. It sends to the log now, with the same fields.' },
  { kind: 'field', what: 'POST /embeds/:id seo_analytics_scriptUrl', why: 'Ordered removed (CCB-S6-040, D-310): the public pages share their origin with the panel, so no setting may put a script of somebody else on one. No stream used it.' },
  {
    kind: 'field',
    what: 'POST /settings key',
    why: 'The five live settings are saved under their own names in one request (logLevel, fileTimeoutMinutes, fileAlertHours, holdDays, holdAbuseThreshold). The handler still accepts the old key/value request.',
  },
  {
    kind: 'field',
    what: 'POST /settings value',
    why: 'See "POST /settings key": each setting is sent under its own name.',
  },
  {
    kind: 'field',
    what: 'POST /interaction [section=archive] stripMediaMetadata',
    why: 'Ordered removed (CCB-S6-035, point 16): the switch changed no file and only hid a label. Files are always cleaned; Media safety says so in one line.',
  },
  {
    kind: 'form',
    what: 'POST /ai/runtime [mode=rules]',
    why: 'The mode in use is stated, not offered as a button that cannot be pressed. The form is there whenever the language model is in use or chosen; the preview runs on fixed rules. verify:ai-admin sends both.',
  },
];

/** A field that is sent under another name, in a form where a script used to send it. */
const RENAMED: Record<string, string> = {
  // Megabytes, which is what the page shows; the script did the arithmetic and still may.
  'POST /music/settings memberUploadMaxBytes': 'memberUploadMb',
};

interface Flat {
  /** `METHOD route` -> the kinds of request seen on it (`section=x`), each with its fields. */
  byRoute: Map<string, { kind: string; form: FormEntry }[]>;
}

const DISCRIMINATORS = ['section', 'action', 'op', 'mode', 'intent'];

function kindOf(key: string): string {
  return [...key.matchAll(/\[([a-z]+)=([^\]]*)\]/g)].map((m) => `${m[1] ?? ''}=${m[2] ?? ''}`).join(' ');
}

function flatten(inv: Inventory, mapGet: boolean): Flat {
  const byRoute = new Map<string, { kind: string; form: FormEntry }[]>();
  for (const form of Object.values(inv.forms)) {
    let route = form.route;
    // A filter form sends to the page it stands on. That page has a new address.
    if (mapGet && form.method === 'GET') route = (legacyTarget(route) ?? route).split('#')[0] ?? route;
    const id = `${form.method} ${route}`;
    const list = byRoute.get(id) ?? [];
    list.push({ kind: kindOf(form.key), form });
    byRoute.set(id, list);
  }
  return { byRoute };
}

/** Whether `after` offers the kind of request `kind` on this route: as a hidden field or as a value. */
function offersKind(after: { kind: string; form: FormEntry }[], kind: string): { kind: string; form: FormEntry }[] {
  if (kind === '') return after;
  const pairs = kind.split(' ').map((p) => p.split('=') as [string, string]);
  return after.filter(({ form }) =>
    pairs.every(([name, value]) => {
      const field = form.fields[name];
      return field !== undefined && field.values.includes(value);
    }),
  );
}

export interface Difference {
  kind: 'field' | 'form' | 'route' | 'option' | 'type';
  what: string;
  detail: string;
}

export function compare(before: Inventory, after: Inventory): Difference[] {
  const out: Difference[] = [];
  const b = flatten(before, true);
  const a = flatten(after, false);

  for (const route of before.routes ?? []) {
    if (!route.startsWith('POST ')) continue;
    if (!(after.routes ?? []).includes(route)) out.push({ kind: 'route', what: route, detail: 'the address no longer exists' });
  }

  for (const [route, forms] of b.byRoute) {
    const afterForms = a.byRoute.get(route) ?? [];
    for (const { kind, form: seen } of forms) {
      // "Move this one into the channels" is named after the stream it stands in, and the
      // preview's streams have new names in every run.
      const form: FormEntry = { ...seen, fields: Object.fromEntries(Object.entries(seen.fields).filter(([n]) => !/^into:/.test(n))) };
      if (Object.keys(seen.fields).some((n) => /^into:/.test(n)) && !afterForms.some((x) => Object.keys(x.form.fields).some((n) => /^into:/.test(n)))) {
        out.push({ kind: 'field', what: `${route} into:*`, detail: 'the field is no longer sent' });
      }
      const label = `${route}${kind ? ` [${kind}]` : ''}`;
      const same = offersKind(afterForms, kind);
      if (same.length === 0) {
        out.push({ kind: 'form', what: label, detail: `no page offers this form any more (it stood on ${form.pages.slice(0, 3).join(', ')})` });
        continue;
      }
      for (const [name, field] of Object.entries(form.fields)) {
        if (name === '_csrf') continue;
        const holders = same.filter((s) => s.form.fields[name] !== undefined);
        if (holders.length === 0) {
          out.push({ kind: 'field', what: `${label} ${name}`, detail: `the field is no longer sent (type ${field.type})` });
          continue;
        }
        const types = new Set(holders.map((h) => h.form.fields[name]?.type));
        const wasChoice = field.type === 'checkbox' || field.type === 'radio';
        if (wasChoice && !types.has(field.type)) {
          out.push({ kind: 'type', what: `${label} ${name}`, detail: `was a ${field.type}, is now ${[...types].join('/')}` });
        }
        if (field.type === 'hidden' && !DISCRIMINATORS.includes(name) && !types.has('hidden') && name !== 'botProfileId' && name !== 'botScope') {
          // A hidden value that became something the operator can edit, or the reverse, is a
          // change of what the form does.
          out.push({ kind: 'type', what: `${label} ${name}`, detail: `was hidden, is now ${[...types].join('/')}` });
        }
        if (field.options) {
          const offered = new Set(holders.flatMap((h) => h.form.fields[name]?.options ?? []));
          for (const option of field.options) {
            if (!offered.has(option)) out.push({ kind: 'option', what: `${label} ${name}=${option}`, detail: 'the choice is no longer offered' });
          }
        }
      }
    }
  }

  for (const request of before.scripted) {
    if (after.scripted.includes(request)) continue;
    // A request a script used to make may be a real form now, which is more than there was: it
    // works without the script. It has to send everything the script sent.
    const m = /^(\S+ \S+) \{([^}]*)\}/.exec(request);
    const wanted = (m?.[2] ?? '').split(',').filter((n) => n !== '');
    const forms = a.byRoute.get(m?.[1] ?? '') ?? [];
    const sent = new Set(forms.flatMap(({ form }) => Object.keys(form.fields)));
    const renamed = (n: string): string => RENAMED[`${m?.[1] ?? ''} ${n}`] ?? n;
    const lost = wanted.filter((n) => !sent.has(renamed(n)));
    if (forms.length > 0 && lost.length === 0) continue;
    if (forms.length > 0) {
      for (const n of lost) out.push({ kind: 'field', what: `${m?.[1] ?? ''} ${n}`, detail: 'the script sent it, the form does not' });
      continue;
    }
    out.push({ kind: 'route', what: `script: ${request}`, detail: 'no page script makes this request any more' });
  }
  return out;
}

async function main(): Promise<void> {
  const before = JSON.parse(readFileSync(resolve('scripts/fixtures/panel-inventory-before.json'), 'utf8')) as Inventory;
  console.log('\nWalking the panel as it is now (three times: each bot, and all bots) ...');
  const after = await takeInventory(['/']);

  const count = (inv: Inventory): string =>
    `${String(inv.pages.length)} page views, ${String(Object.keys(inv.forms).length)} forms, ` +
    `${String(Object.values(inv.forms).reduce((n, f) => n + Object.keys(f.fields).length, 0))} fields, ` +
    `${String((inv.routes ?? []).filter((r) => r.startsWith('POST ')).length)} POST routes`;
  console.log(`  before: ${count(before)}`);
  console.log(`  now:    ${count(after)}`);

  console.log('\n1. Nothing a page links to is broken');
  // The two links to the marketing site lead out of the panel; they were "broken" before too.
  const broken = after.broken.filter((b) => !/ \/en(\/docs)?$/.test(b));
  check('every link inside the panel leads to a page', broken.length === 0, broken.slice(0, 12).join(' | '));

  console.log('\n2. Every address, form, field and choice of before is still there');
  const differences = compare(before, after);
  const excused = (d: Difference): boolean => EXCEPTIONS.some((e) => e.what === d.what);
  const open = differences.filter((d) => !excused(d));
  check(
    `nothing is missing that is not accounted for (${String(differences.length)} difference(s), ${String(EXCEPTIONS.length)} accounted for)`,
    open.length === 0,
  );
  for (const d of open) console.log(`         ${d.kind.toUpperCase()}  ${d.what}: ${d.detail}`);

  console.log('\n3. Every exception still excuses something');
  for (const e of EXCEPTIONS) {
    const still = differences.some((d) => d.what === e.what);
    check(e.what, still, still ? '' : 'nothing differs here any more; remove the exception');
  }

  console.log('\n4. The comparison can fail');
  const anyKey = Object.keys(after.forms).find((k) => k.startsWith('POST ') && Object.keys(after.forms[k]?.fields ?? {}).some((n) => n !== '_csrf'));
  if (!anyKey) {
    check('a form to remove a field from exists', false);
  } else {
    const mutated = JSON.parse(JSON.stringify(after)) as Inventory;
    const form = mutated.forms[anyKey] as FormEntry;
    const victim = Object.keys(form.fields).find((n) => n !== '_csrf' && !DISCRIMINATORS.includes(n)) ?? '';
    // Remove the field from every form on that route, as a page that lost it would.
    for (const f of Object.values(mutated.forms)) if (f.route === form.route && f.method === form.method) delete f.fields[victim];
    const found = compare(after, mutated);
    check(
      `a field taken out of the panel is reported (${anyKey} ${victim})`,
      found.some((d) => d.kind === 'field' && d.what.endsWith(` ${victim}`)),
      `${String(found.length)} difference(s)`,
    );
    const none = compare(after, after);
    check('and the panel compared with itself differs in nothing', none.length === 0, String(none.length));
  }

  console.log('\nAccounted for:');
  for (const e of EXCEPTIONS) console.log(`  ${e.kind}  ${e.what}\n      ${e.why}`);

  console.log(failures === 0 ? '\nPanel inventory: PASSED\n' : `\nPanel inventory: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

const isMain = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/verify-panel-inventory.ts') ?? false;
if (isMain) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
