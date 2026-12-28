/**
 * System, Security (Addendum 4 / A4.5; rebuilt in sections under CCB-S6-035).
 *
 * Every control is a real setting persisted in `settings` and audited on change: the
 * passkeys and what a new one must be, the password sign-in with its 6-digit code, the
 * sessions, access by address, the sign-in lockout, alerts and the browser headers, plus
 * the record of sign-ins and security changes.
 *
 * THIS IS THE HOSTILE-FACING PAGE, and the rebuild moved markup and addresses only. Every
 * POST keeps its address, its field names and its `section` discriminator, writes what it
 * wrote and audits what it audited; only where it sends the browser afterwards changed.
 *
 * WHY SOME CONTROLS SIT OUTSIDE THEIR FORM. A section is one form, and a form cannot hold
 * another. A section here often needs both: "Passkeys" holds the rename and remove actions
 * of each passkey AND the settings for a new one. So the actions are empty `<form hidden>`
 * elements at the end of the section, and their controls point at them with the `form`
 * attribute. That is plain HTML, works without a script, and the script for the passkey
 * ceremony (`assets/auth.js`) still finds `#register-passkey`, `#passkey-name` and
 * `#security-status` exactly as before.
 *
 * A LOCK-OUT IS THE WORST THING THIS PAGE CAN DO. The one guard the server has (the
 * password sign-in cannot be switched off while no passkey exists) is kept as it was.
 * Every other way of shutting oneself out is said beside its control in amber, because
 * this file may not add a refusal the mechanisms do not have.
 *
 * ONE REFUSAL WAS ADDED, on the coordinator's finding: an address to notify that the
 * settings module would store as empty (anything not https) used to come back as "saved"
 * while it switched the alerts off. It is now refused in words and nothing is written.
 * A valid address and an empty one are stored exactly as before.
 */

import type { FastifyInstance } from 'fastify';
import qrcode from 'qrcode';
import { writeAudit, recentAudit } from '../../db/audit.js';
import {
  countCredentials,
  deleteCredential,
  getTotp,
  listCredentials,
  renameCredential,
  setTotpEnabled,
  setTotpSecret,
} from '../../db/webauthn.js';
import {
  DEFAULT_CSP,
  DEFAULT_SECURITY,
  normalizeSecurity,
  securityProblem,
  type SecuritySettings,
} from '../../security/settings.js';
import { newTotpSecret, totpKeyUri, verifyTotp } from '../auth.js';
import { escapeHtml, html, page, raw, type SafeHtml } from '../html.js';
import { asks, type Question } from '../panel/ask.js';
import type { ViewContext } from '../server.js';
import { STEP_UP_WINDOW_MS } from '../security/routes.js';
import { needsStepUp } from '../security/stepup.js';
import { factList, field, flash, fmtDate, pageHead, row, section, table, tag, symbolFor } from './ui.js';
import { failureText } from '../failure.js';

const PAGE = '/system/security';

/** The settings and actions of this page hold for the panel itself, whichever bot is edited. */
/*
 * THE LARGEST VALUE each number field takes is typed here from `normalizeSecurity`, which
 * holds the bounds and exports none of them. The server cuts a larger value down to the
 * bound and says "saved", so the field stops at the same number and its row says the range.
 * `verify:security` sends one more than each bound and reads the bound back, so a bound
 * that moves in the settings module and not here goes red.
 */
const SCOPE = 'all';

/** What the record calls an event, in plain words. Anything not listed is shown as recorded. */
const EVENT_WORDS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.login_failed': 'Sign-in failed',
  'auth.stepup': 'Passkey confirmed again',
  'passkey.register': 'Passkey added',
  'passkey.register_rejected': 'A new passkey was refused',
  'passkey.counter_regression': 'Passkey locked because it looked copied',
  'passkey.rename': 'Passkey renamed',
  'passkey.revoke': 'Passkey removed',
  'security.update': 'Security settings changed',
  'security.totp_enroll': 'Authenticator app set up, not yet confirmed',
  'security.totp_enable': 'Authenticator app switched on',
  'security.totp_disable': 'Authenticator app switched off',
  'security.logout_others': 'Other sessions signed out',
};

/**
 * An empty form that controls elsewhere in the section belong to.
 *
 * ALWAYS AN ACTION, never a set of settings: it carries no `data-save`, so the save bar
 * leaves it alone and its own button sends it. Settings stand in their section's form.
 */
function sideForm(
  id: string,
  action: string,
  csrf: string,
  o: { hidden?: Record<string, string> } = {},
): SafeHtml {
  return html`<form id="${id}" method="post" action="${action}" hidden>
    <input type="hidden" name="_csrf" value="${csrf}" />
    ${Object.entries(o.hidden ?? {}).map(
      ([name, value]) => html`<input type="hidden" name="${name}" value="${value}" />`,
    )}
  </form>`;
}

/** The button of a side form, standing in a row. */
function sideButton(
  form: string,
  label: string,
  o: { tone?: 'primary' | 'quiet' | 'danger'; small?: boolean; confirm?: Question } = {},
): SafeHtml {
  const cls = o.tone === 'primary' ? 'b1' : o.tone === 'danger' ? 'b3' : 'b2';
  return html`<button
    type="submit"
    form="${form}"
    class="bt ${cls}${o.small ? ' bt-s' : ''}"
    ${asks(o.confirm)}
  >
    ${symbolFor(label)}${label}
  </button>`;
}

/**
 * Puts a section's side forms inside the section, after its own form.
 *
 * Inside, so that the save bar names the right section when one of them is refused; after
 * the section's form, because a form cannot stand in another.
 */
function withSideForms(sectionHtml: SafeHtml, forms: (SafeHtml | null | false)[]): SafeHtml {
  const tail = '</section>';
  const at = sectionHtml.value.lastIndexOf(tail);
  if (at === -1) throw new Error('Security page: a section did not end as a section.');
  const extra = forms.map((f) => (f ? f.value : '')).join('');
  return raw(`${sectionHtml.value.slice(0, at)}${extra}${tail}${sectionHtml.value.slice(at + tail.length)}`);
}

/** A standing warning inside a section. Amber: something here can shut the operator out. */
function caution(title: string, detail: string | SafeHtml, id?: string): SafeHtml {
  return html`<div class="nb nb-warn" role="note" ${id ? raw(`id="${escapeHtml(id)}"`) : ''} data-caution>
    <div class="nbm">
      <span class="nbt"><span class="dot" aria-hidden="true"></span><span>${title}</span></span>
      <span class="nbd">${detail}</span>
    </div>
  </div>`;
}

/** A row's amber line, only when there is one to say. */
function warnOf(text: string | null): { warn?: string } {
  return text === null ? {} : { warn: text };
}

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

interface SessionLine {
  username: string;
  method: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export function registerSecurity(app: FastifyInstance, ctx: ViewContext): void {
  const { db, security } = ctx;

  /** The sessions still inside their lifetime, newest activity first. Never an id or a token. */
  async function liveSessions(currentId: string | null): Promise<SessionLine[]> {
    const { rows } = await db.query<{
      id: string;
      username: string;
      auth_method: string;
      created_at: string | Date;
      last_seen_at: string | Date;
    }>(
      `SELECT id, username, auth_method, created_at, last_seen_at
       FROM admin_sessions ORDER BY last_seen_at DESC LIMIT 50`,
    );
    const s = security.get().session;
    const idleMs = s.idleTimeoutMinutes * 60000;
    const absoluteMs = s.absoluteMaxHours * 3600000;
    const now = Date.now();
    return rows
      .map((r) => ({
        username: r.username,
        method: r.auth_method,
        created: new Date(r.created_at),
        seen: new Date(r.last_seen_at),
        current: r.id === currentId,
      }))
      .filter((r) => now - r.seen.getTime() <= idleMs && now - r.created.getTime() <= absoluteMs)
      .map((r) => ({
        username: r.username,
        method: r.method,
        createdAt: r.created.toISOString(),
        lastSeenAt: r.seen.toISOString(),
        current: r.current,
      }));
  }

  app.get<{ Querystring: { saved?: string; error?: string; ok?: string; totp?: string } }>(
    PAGE,
    async (req, reply) => {
      const s = security.get();
      const d = DEFAULT_SECURITY;
      const csrf = req.session?.csrfToken ?? '';
      const creds = await listCredentials(db);
      const credCount = await countCredentials(db);
      const totp = await getTotp(db);
      const events = (await recentAudit(db, 200)).filter((a) =>
        /^(auth|passkey|security)\./.test(a.action),
      );
      const stepUp = await needsStepUp(ctx, req.session ?? null);
      const sessions = await liveSessions(req.session?.sessionId ?? null);
      const stepUpMinutes = Math.round(STEP_UP_WINDOW_MS / 60000);

      /* ── Passkeys ──────────────────────────────────────────────────────── */

      const passkeyRows = creds.map((c) => {
        const lastUsable = !c.locked && credCount === 1;
        const model =
          c.aaguid && !/^[0-]+$/.test(c.aaguid) ? `Device model ${c.aaguid}.` : 'The device did not say which model it is.';
        const kept = c.backedUp ? 'Synced between your devices by its maker.' : 'Stays on the one device it was made on.';
        return row({
          label: c.name,
          id: `passkey-${String(c.id)}`,
          hint: `${kept} Added ${fmtDate(c.createdAt)}, ${c.lastUsedAt ? `last used ${fmtDate(c.lastUsedAt)}` : 'never used since'}. ${model}`,
          ...warnOf(
            c.locked
              ? 'Locked: a sign-in looked as if this passkey had been copied. It cannot sign in any more. Remove it and add it again.'
              : lastUsable && !s.breakGlass.enabled
                ? 'This is your only usable passkey and the password sign-in is off. Remove it and nobody can sign in.'
                : lastUsable
                  ? 'This is your only usable passkey.'
                  : null,
          ),
          free: true,
          control: html`<span class="fw sy-name"
              ><input
                class="fd"
                name="name"
                form="pk-rename-${String(c.id)}"
                value="${c.name}"
                maxlength="80"
                aria-label="New name for the passkey ${c.name}"
            /></span>
            ${sideButton(`pk-rename-${String(c.id)}`, 'Rename', { small: true })}
            ${sideButton(`pk-delete-${String(c.id)}`, 'Remove', {
              small: true,
              tone: 'danger',
              confirm: {
                ask:
                  lastUsable && !s.breakGlass.enabled
                    ? `Remove "${c.name}"? It is your only usable passkey and the password sign-in is off: nobody could sign in afterwards.`
                    : `Remove the passkey "${c.name}"? It can no longer sign in afterwards.`,
                yes: 'Yes, remove it',
                done: 'Removed',
                gone: '.rw',
              },
            })}`,
        });
      });

      const passkeys = withSideForms(
        section({
          title: 'Passkeys',
          id: 'passkeys',
          purpose:
            'How you sign in: a passkey on your phone, your computer or a security key. Every passkey here opens the whole panel.',
          scope: SCOPE,
          form: { action: '/security', csrf, hidden: { section: 'passkey' } },
          rows: [
            credCount < 2
              ? caution(
                  credCount === 0 ? 'No passkey yet' : 'Only one passkey',
                  'Add passkeys on at least two devices, one of them a security key if you can, before you switch the password sign-in off. If your only passkey is lost and the password is off, nobody can sign in.',
                  'passkeys-few',
                )
              : null,
            ...passkeyRows,
            creds.length === 0
              ? row({ label: 'No passkey is registered', id: 'passkeys-none', hint: 'You are signed in with the password. Add a passkey below.' })
              : null,
            row({
              label: 'Add a passkey',
              id: 'add-passkey',
              hint: 'Give it a name you will recognise, then confirm on the device with your fingerprint, face, PIN or security key. This step needs scripts switched on in the browser.',
              free: true,
              control: html`<span class="fw sy-name"
                  ><input
                    class="fd"
                    id="passkey-name"
                    form=""
                    placeholder="such as Phone or Security key"
                    maxlength="80"
                    aria-label="Name for the new passkey"
                /></span>
                <button id="register-passkey" type="button" class="bt b1">Add a passkey</button>`,
            }),
            // Filled by assets/auth.js when adding a passkey fails.
            html`<div id="security-status" class="hidden nb nb-warn" role="alert"></div>`,
          ],
          advanced: [
            row({
              label: 'Fingerprint, face or PIN at every use',
              hint: 'Whether the device must check that it is you, and not only that somebody holds it.',
              control: field.select(
                'userVerification',
                s.passkey.userVerification,
                [
                  ['required', 'Always'],
                  ['preferred', 'When the device can'],
                ],
                { def: d.passkey.userVerification },
              ),
            }),
            row({
              label: 'Where a new passkey is kept',
              hint: 'Signing in here asks for no user name, so the passkey has to be kept on the device itself to be found.',
              ...warnOf(
                s.passkey.residentKey === 'preferred'
                  ? 'A passkey that ends up not kept on its device cannot sign in here.'
                  : null,
              ),
              control: field.select(
                'residentKey',
                s.passkey.residentKey,
                [
                  ['required', 'On the device, always'],
                  ['preferred', 'On the device when it can'],
                ],
                { def: d.passkey.residentKey },
              ),
            }),
            row({
              label: 'Ask a new passkey which model it is',
              hint: 'Needed only when the models are limited below. "Indirect" is stored and works like "Do not ask".',
              control: field.select(
                'attestation',
                s.passkey.attestation,
                [
                  ['none', 'Do not ask'],
                  ['indirect', 'Indirect'],
                  ['direct', 'Ask'],
                ],
                { def: d.passkey.attestation },
              ),
            }),
            row({
              label: 'Device models a new passkey may be',
              hint: 'One model id (AAGUID) per line. Empty: any model. Checked when a passkey is added; the passkeys you have stay. A line that is not a model id is dropped.',
              control: field.area('allowedAaguids', s.passkey.allowedAaguids.join('\n'), {
                rows: 2,
                mono: true,
                def: d.passkey.allowedAaguids.join('\n'),
                defText: 'empty, any model',
              }),
            }),
          ],
        }),
        creds.flatMap((c) => [
          sideForm(`pk-rename-${String(c.id)}`, `/security/passkey/${String(c.id)}/rename`, csrf),
          sideForm(`pk-delete-${String(c.id)}`, `/security/passkey/${String(c.id)}/delete`, csrf),
        ]),
      );

      /* ── The password, and its 6-digit code ────────────────────────────── */

      // Only the picture the enrol step made is ever put into the page.
      const qr = req.query.totp && req.query.totp.startsWith('data:image/png;base64,') ? req.query.totp : null;
      const totpState = totp?.enabled ? 'on' : totp ? 'started' : 'none';

      const breakGlass = withSideForms(
        section({
          title: 'Password sign-in',
          id: 'password',
          purpose:
            'The way in when no passkey is at hand: the user name and password set in the environment of the service. Called break-glass, because it is for setting up and for emergencies.',
          scope: SCOPE,
          form: { action: '/security', csrf, hidden: { section: 'breakglass' } },
          rows: [
            !s.breakGlass.enabled && credCount === 0
              ? caution(
                  'Nobody can sign in once this session ends',
                  'The password sign-in is off and no usable passkey is registered. Add a passkey or switch the password sign-in on before you leave.',
                  'locked-out',
                )
              : null,
            row({
              label: 'Sign in with the password',
              id: 'password-sign-in',
              hint: 'Off: only a passkey opens the panel.',
              ...(credCount === 0
                ? {
                    blocked: html`Cannot be switched off yet: no passkey is registered, and that would lock you out.
                      <a href="#add-passkey">Add a passkey</a> first.`,
                  }
                : credCount === 1
                  ? { warn: 'You have one usable passkey. With this off and that passkey lost, nobody can sign in.' }
                  : {}),
              control: field.toggle('enabled', s.breakGlass.enabled, { def: d.breakGlass.enabled }),
            }),
            row({
              label: 'Ask for a 6-digit code with the password',
              id: 'password-code',
              hint: 'The password alone is then not enough: the code from your authenticator app is asked for as well. Set the app up below first.',
              ...warnOf(
                s.breakGlass.totpRequired && totpState !== 'on'
                  ? 'A code is asked for and no authenticator app is switched on, so the password cannot sign anybody in right now. Set the app up below, or switch this off.'
                  : null,
              ),
              control: field.toggle('totpRequired', s.breakGlass.totpRequired, { def: d.breakGlass.totpRequired }),
            }),
            row({
              label: 'Authenticator app',
              id: 'authenticator',
              hint:
                totpState === 'on'
                  ? 'Set up and switched on. It gives the 6-digit code the password sign-in can ask for.'
                  : totpState === 'started'
                    ? 'Started and not confirmed: no code from it counts yet. Set it up again to get a new picture to scan.'
                    : 'Not set up. Setting it up shows a picture to scan with the app, then asks for one code to confirm.',
              free: true,
              control: html`${tag(
                  totpState === 'on' ? 'switched on' : totpState === 'started' ? 'not confirmed' : 'not set up',
                  totpState === 'on' ? 'on' : 'off',
                )}
                ${sideButton('totp-enroll', totp ? 'Set up again' : 'Set up', {
                  small: true,
                  ...(totpState === 'on'
                    ? {
                        confirm: {
                          ask: 'Set the authenticator app up again? The secret in your app is replaced at once, and no code counts until you have confirmed the new one.',
                          yes: 'Yes, set it up again',
                          done: 'Started',
                        },
                      }
                    : {}),
                })}
                ${totpState === 'on'
                  ? sideButton('totp-disable', 'Switch off', {
                      small: true,
                      confirm: {
                        ask: s.breakGlass.totpRequired
                          ? 'Switch the authenticator app off? A code is still asked for with the password, so the password could not sign anybody in afterwards.'
                          : 'Switch the authenticator app off? Its codes count for nothing afterwards.',
                        yes: 'Yes, switch it off',
                        done: 'Switched off',
                      },
                    })
                  : null}`,
            }),
            qr
              ? row({
                  label: 'Confirm the authenticator app',
                  id: 'totp-confirm',
                  hint: 'Scan the picture with the app, then enter the 6 digits it shows. Until then no code counts.',
                  free: true,
                  control: html`<img class="sy-qr" src="${qr}" alt="Picture to scan with the authenticator app" width="160" height="160" />
                    <span class="fw sy-code"
                      ><input
                        class="fd"
                        name="token"
                        form="totp-enable"
                        inputmode="numeric"
                        autocomplete="one-time-code"
                        placeholder="6 digits"
                        aria-label="The 6 digits the app shows"
                    /></span>
                    ${sideButton('totp-enable', 'Switch the app on', { tone: 'primary' })}`,
                })
              : null,
          ],
        }),
        [
          sideForm('totp-enroll', '/security/totp/enroll', csrf),
          totpState === 'on' ? sideForm('totp-disable', '/security/totp/disable', csrf) : null,
          qr ? sideForm('totp-enable', '/security/totp/enable', csrf) : null,
        ],
      );

      // THE THREE ARGON2 NUMBERS HAVE NO CONTROL HERE (coordinator's decision, CCB-S6-035).
      // Nothing reads them: `scripts/hash-password.ts` hashes with a cost of its own and
      // checking a password takes the cost from the stored hash. A control with nothing
      // behind it is not shipped, so the page states the fact under "Fixed, not settings".
      // The handler below still accepts `section=argon2` and the stored values stay.

      /* ── Sessions ──────────────────────────────────────────────────────── */

      const others = sessions.filter((x) => !x.current).length;
      const sessionSection = withSideForms(
        section({
          title: 'Who is signed in',
          id: 'sessions',
          purpose: 'Every session that is open right now, and how long one lasts.',
          scope: SCOPE,
          form: { action: '/security', csrf, hidden: { section: 'session' } },
          rows: [
            ...sessions.map((x, i) =>
              row({
                label: x.current ? `${x.username}, this session` : x.username,
                id: `session-${String(i + 1)}`,
                hint: `Signed in with ${x.method === 'passkey' ? 'a passkey' : 'the password'} on ${fmtDate(x.createdAt)}. Last seen ${fmtDate(x.lastSeenAt)}.`,
                control: x.current ? tag('you', 'on') : tag('another session'),
              }),
            ),
            row({
              label: 'Sign out everywhere else',
              id: 'sign-out-others',
              hint:
                others === 0
                  ? 'Ends every session but this one. Right now there is no other.'
                  : `Ends every session but this one: ${plural(others, 'other session is', 'other sessions are')} open.`,
              control: sideButton('logout-others', 'Sign out the others'),
            }),
            row({
              label: 'Ask for your passkey again before a change',
              id: 'passkey-again',
              hint: `On: every change in this panel, a save, a deletion, an approval, needs your passkey first unless it was used in the last ${String(stepUpMinutes)} minutes. Signing out is never held back. Has no effect while no passkey is registered.`,
              warn: 'With this on, somebody who signed in with the password and has no passkey at hand can change nothing here, this switch included.',
              control: field.toggle('stepUpForSensitive', s.session.stepUpForSensitive, {
                def: d.session.stepUpForSensitive,
              }),
            }),
          ],
          advanced: [
            row({
              label: 'Signed out after this long without a click',
              hint: 'Counted from the last page you opened or change you made. 5 minutes to 43200, which is 30 days.',
              control: field.number('idleTimeoutMinutes', s.session.idleTimeoutMinutes, {
                min: 5, max: 43200,
                unit: 'minutes',
                def: d.session.idleTimeoutMinutes,
              }),
            }),
            row({
              label: 'Signed out at the latest after',
              hint: 'Counted from the sign-in, however busy the session is. 1 hour to 720, which is 30 days.',
              control: field.number('absoluteMaxHours', s.session.absoluteMaxHours, {
                min: 1, max: 720,
                unit: 'hours',
                def: d.session.absoluteMaxHours,
              }),
            }),
            row({
              label: 'Signed in on several devices at once',
              hint: 'With only one allowed, a new sign-in ends every other session.',
              control: field.select(
                'concurrent',
                s.session.concurrent,
                [
                  ['multiple', 'Allowed'],
                  ['single', 'Only one at a time'],
                ],
                { def: d.session.concurrent },
              ),
            }),
          ],
        }),
        [sideForm('logout-others', '/security/logout-others', csrf)],
      );

      /* ── Access by address ─────────────────────────────────────────────── */

      const access = section({
        title: 'Access by address',
        id: 'access',
        purpose:
          'Limits which internet addresses reach this panel at all, sign-in page included. Off as shipped: a passkey follows you, an address does not.',
        scope: SCOPE,
        form: { action: '/security', csrf, hidden: { section: 'ipaccess' } },
        rows: [
          s.ipAccess.mode !== 'off' && s.ipAccess.list.length === 0
            ? caution(
                'The list is empty, so every address is let in',
                'A rule with no address in it does nothing. Add the addresses, or choose "Every address".',
                'access-empty',
              )
            : null,
          row({
            label: 'Your address right now',
            id: 'your-address',
            hint: 'What this panel sees as the address you are connecting from. On a mobile or satellite connection it changes by itself.',
            control: html`<code>${req.ip}</code>`,
          }),
          row({
            label: 'Who may reach this panel',
            id: 'access-mode',
            hint: 'The public stream and the website are not affected.',
            warn: 'A rule that leaves out your own address shuts you out at your next click. It can then only be undone in the database on the host.',
            control: field.select(
              'mode',
              s.ipAccess.mode,
              [
                ['off', 'Every address'],
                ['allow', 'Only the addresses below'],
                ['deny', 'Every address but the ones below'],
              ],
              { def: d.ipAccess.mode },
            ),
          }),
          row({
            label: 'Addresses',
            id: 'access-list',
            hint: 'One address or range per line, such as 203.0.113.7 or 203.0.113.0/24. A line that is not an address is dropped.',
            control: field.area('list', s.ipAccess.list.join('\n'), {
              rows: 3,
              mono: true,
              def: d.ipAccess.list.join('\n'),
            }),
          }),
        ],
      });

      /* ── Wrong sign-ins ────────────────────────────────────────────────── */

      const r = s.rateLimit;
      const lockout = section({
        title: 'Wrong sign-ins and lockout',
        id: 'lockout',
        purpose: 'What happens to an address that keeps getting the sign-in wrong, and how fast one address may ask.',
        scope: SCOPE,
        form: { action: '/security', csrf, hidden: { section: 'ratelimit' } },
        rows: [
          row({
            label: 'The rule right now',
            id: 'lockout-rule',
            hint: `${plural(r.loginMaxAttempts, 'wrong sign-in', 'wrong sign-ins')} from one address within ${plural(r.loginWindowMinutes, 'minute', 'minutes')} shut that address out for ${plural(r.lockoutMinutes, 'minute', 'minutes')}. Passwords and passkeys are counted apart, so a mistyped password never closes the passkey. A browser you have signed in with before is counted for itself: what a stranger does, at your address or any other, does not shut you out of it. The count is kept in memory, so restarting the service clears it. ${
              r.globalPerMinute > 0
                ? `Whoever is not signed in may send ${plural(r.globalPerMinute, 'request', 'requests')} a minute.`
                : 'There is no limit on how fast somebody who is not signed in may ask.'
            }`,
            wideText: true,
          }),
        ],
        advanced: [
          row({
            label: 'Wrong sign-ins before an address is shut out',
            hint: 'The last of these is the one that shuts it out. 1 to 100.',
            control: field.number('loginMaxAttempts', r.loginMaxAttempts, {
              min: 1, max: 100,
              unit: 'tries',
              def: d.rateLimit.loginMaxAttempts,
            }),
          }),
          row({
            label: 'Counted within',
            hint: 'A wrong sign-in older than this is forgotten. 1 minute to 1440, which is a day.',
            control: field.number('loginWindowMinutes', r.loginWindowMinutes, {
              min: 1, max: 1440,
              unit: 'minutes',
              def: d.rateLimit.loginWindowMinutes,
            }),
          }),
          row({
            label: 'Shut out for',
            hint: 'How long the address is refused, with the right password too. 1 minute to 1440, which is a day.',
            control: field.number('lockoutMinutes', r.lockoutMinutes, {
              min: 1, max: 1440,
              unit: 'minutes',
              def: d.rateLimit.lockoutMinutes,
            }),
          }),
          row({
            label: 'Requests an address may send without signing in',
            hint: '0 means no limit, and 100000 is the most. It is never applied to you while you are signed in, and not to the public stream.',
            control: field.number('globalPerMinute', r.globalPerMinute, {
              min: 0, max: 100000,
              unit: 'a minute',
              def: d.rateLimit.globalPerMinute,
            }),
          }),
        ],
      });

      /* ── Alerts ────────────────────────────────────────────────────────── */

      const alerts = section({
        title: 'Alerts',
        id: 'alerts',
        purpose: 'Tells another service when something about the sign-in looks wrong.',
        scope: SCOPE,
        form: { action: '/security', csrf, hidden: { section: 'alerting' } },
        rows: [
          row({
            label: 'Address to notify',
            hint: 'Called when an address is shut out after wrong passwords, and when a passkey is locked because it looks copied. Has to begin with https:// and lead to the open internet; an address of this server or its own network is refused, and an answer that points somewhere else is not followed. Empty: nobody is told.',
            control: field.text('webhookUrl', s.alerting.webhookUrl, {
              placeholder: 'https://',
              def: d.alerting.webhookUrl,
              defText: 'empty, nobody is told',
            }),
          }),
        ],
      });

      /* ── What the browser is told ──────────────────────────────────────── */

      const h = s.headers;
      const browser = withSideForms(
        section({
          title: 'What the browser is told',
          id: 'browser',
          purpose:
            'Rules every page of this panel sends along, which the browser then enforces: what a page may load, and that it is only ever opened over https.',
          scope: SCOPE,
          form: { action: '/security', csrf, hidden: { section: 'headers' } },
          rows: [
            row({
              label: 'Put the page policy back to the one it ships with',
              id: 'policy-reset',
              hint:
                h.csp === DEFAULT_CSP
                  ? 'The page policy says what a page of this panel may load and run. It is the shipped one right now.'
                  : 'The page policy says what a page of this panel may load and run. It was changed; this undoes that in one step.',
              control: html`${h.csp === DEFAULT_CSP ? null : tag('changed')}
                ${sideButton('csp-reset', 'Reset the page policy')}`,
            }),
          ],
          advanced: [
            row({
              label: 'Page policy',
              id: 'page-policy',
              hint: 'Sent as Content-Security-Policy. Saved empty, it goes back to the shipped one.',
              warn: 'A policy that forbids the panel its own scripts, styles or forms can leave this page unusable, the reset included. It can then only be undone in the database on the host.',
              control: field.area('csp', h.csp, { rows: 4, mono: true, def: d.headers.csp, defText: 'the shipped policy' }),
            }),
            row({
              label: 'Browsers insist on https for',
              hint: 'How long a browser that has opened the panel refuses to open it without https. Sent as Strict-Transport-Security; 0 sends none, and 63072000, two years, is the most.',
              control: field.number('hstsMaxAge', h.hstsMaxAge, {
                min: 0, max: 63072000,
                unit: 'seconds',
                def: d.headers.hstsMaxAge,
              }),
            }),
            row({
              label: 'Also for every address under this host name',
              hint: 'A sub-address without https then stops opening in a browser that has been here.',
              control: field.toggle('hstsIncludeSubdomains', h.hstsIncludeSubdomains, {
                def: d.headers.hstsIncludeSubdomains,
              }),
            }),
            row({
              label: 'Allow the host onto the https list built into browsers',
              hint: 'Adds "preload" to the same rule. By itself it changes nothing; it lets the host be entered in a list that is hard to leave again.',
              control: field.toggle('hstsPreload', h.hstsPreload, { def: d.headers.hstsPreload }),
            }),
            row({
              label: 'What a link out of the panel tells the other site',
              hint: 'Sent as Referrer-Policy.',
              control: field.text('referrerPolicy', h.referrerPolicy, { def: d.headers.referrerPolicy, maxlength: 100 }),
            }),
            row({
              label: 'Device features a page of the panel may use',
              hint: 'Sent as Permissions-Policy. Empty sends none.',
              control: field.text('permissionsPolicy', h.permissionsPolicy, {
                def: d.headers.permissionsPolicy,
                maxlength: 500,
              }),
            }),
          ],
        }),
        [sideForm('csp-reset', '/security', csrf, { hidden: { section: 'headers-reset' } })],
      );

      /* ── What cannot be changed, and what happened ─────────────────────── */

      const fixed = section({
        title: 'Fixed, not settings',
        id: 'fixed',
        purpose: 'Protections that are built in and have no switch.',
        scope: SCOPE,
        body: html`<div class="cb">
          ${factList([
            ['Where a visitor address is taken from', 'From the web server on this machine and from nobody else, so a visitor cannot claim to be another address.'],
            ['The sign-in cookie', 'Sent over https only, hidden from scripts, never sent along from another site, and signed.'],
            ['A change sent from another site', 'Refused. Every change has to carry the token of your own session.'],
            ['The panel inside a frame on another site', 'Refused.'],
            ['Search engines', 'Every page of the panel tells them not to list it.'],
            [
              'How the password is kept',
              html`As an Argon2id hash, never as the password. How costly the hash is to work out is written
                into the hash itself when it is made on the server, with <code>scripts/hash-password.ts</code>.`,
            ],
            ['Usable passkeys', String(credCount)],
          ])}
        </div>`,
      });

      const feed = section({
        title: 'Sign-ins and security changes',
        id: 'events',
        purpose: 'The 40 newest entries of the record: every sign-in, every failed one, and every change made on this page.',
        scope: SCOPE,
        body:
          events.length > 0
            ? table(
                ['When', 'What', 'On', 'Who'],
                events.slice(0, 40).map((e) => {
                  const anomaly = /counter_regression|lockout|login_failed|register_rejected/.test(e.action);
                  const words = EVENT_WORDS[e.action] ?? e.action;
                  return html`<tr>
                    <td style="white-space:nowrap">${fmtDate(e.at)}</td>
                    <td>${anomaly ? tag(words, 'warn') : words}</td>
                    <td class="mut">${e.target ?? ''}</td>
                    <td class="mut">${e.actor}</td>
                  </tr>`;
                }),
                560,
              )
            : html`<div class="cb mut"><p>Nothing has been recorded yet.</p></div>`,
      });

      const body = html`
        ${pageHead('system:security')} ${flash(req.query)}
        ${stepUp
          ? html`<div class="nb nb-plain" role="status" id="passkey-asked">
              <div class="nbm">
                <span class="nbt"><span>A change here will ask for your passkey first</span></span>
                <span class="nbd"
                  >It was not used in the last ${String(stepUpMinutes)} minutes. Without scripts in the browser
                  a change is refused instead.</span
                >
              </div>
            </div>`
          : null}
        ${passkeys} ${breakGlass} ${sessionSection} ${access} ${lockout} ${alerts} ${browser} ${fixed} ${feed}
      `;
      reply.type('text/html');
      return page({
        title: 'Security',
        active: 'system:security',
        csrfToken: csrf,
        stepUpRequired: stepUp,
        body,
      });
    },
  );

  // --- Settings update (section-based) ---
  app.post('/security', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const section = typeof b['section'] === 'string' ? b['section'] : '';
    const actor = req.session?.username ?? 'unknown';
    const cur = security.get();
    const next: SecuritySettings = structuredClone(cur);
    const str = (k: string): string => {
      const v = b[k];
      return typeof v === 'string' ? v : '';
    };
    const on = (k: string): boolean => b[k] === 'on';

    try {
      switch (section) {
        case 'passkey':
          next.passkey = normalizeSecurity({
            passkey: {
              userVerification: str('userVerification'),
              residentKey: str('residentKey'),
              attestation: str('attestation'),
              allowedAaguids: str('allowedAaguids'),
            },
          }).passkey;
          break;
        case 'breakglass': {
          const enabled = on('enabled');
          if (!enabled && (await countCredentials(db)) === 0) {
            return reply.redirect(
              `${PAGE}?error=` +
                encodeURIComponent('Add a passkey before you switch the password sign-in off.'),
            );
          }
          next.breakGlass = { enabled, totpRequired: on('totpRequired') };
          break;
        }
        case 'session':
          next.session = {
            idleTimeoutMinutes: Number(str('idleTimeoutMinutes')),
            absoluteMaxHours: Number(str('absoluteMaxHours')),
            stepUpForSensitive: on('stepUpForSensitive'),
            concurrent: str('concurrent') === 'single' ? 'single' : 'multiple',
          };
          break;
        case 'ratelimit':
          next.rateLimit = {
            loginMaxAttempts: Number(str('loginMaxAttempts')),
            loginWindowMinutes: Number(str('loginWindowMinutes')),
            lockoutMinutes: Number(str('lockoutMinutes')),
            globalPerMinute: Number(str('globalPerMinute')),
          };
          break;
        case 'ipaccess':
          next.ipAccess = normalizeSecurity({
            ipAccess: { mode: str('mode'), list: str('list') },
          }).ipAccess;
          break;
        case 'headers':
          next.headers = {
            csp: str('csp'),
            hstsMaxAge: Number(str('hstsMaxAge')),
            hstsIncludeSubdomains: on('hstsIncludeSubdomains'),
            hstsPreload: on('hstsPreload'),
            referrerPolicy: str('referrerPolicy'),
            permissionsPolicy: str('permissionsPolicy'),
          };
          break;
        case 'headers-reset':
          next.headers = { ...next.headers, csp: DEFAULT_CSP };
          break;
        case 'argon2':
          next.argon2 = {
            memoryCostKiB: Number(str('memoryCostKiB')),
            timeCost: Number(str('timeCost')),
            parallelism: Number(str('parallelism')),
          };
          break;
        case 'alerting': {
          const typed = str('webhookUrl').trim();
          next.alerting = { webhookUrl: typed };
          break;
        }
        default:
          return reply.redirect(`${PAGE}?error=` + encodeURIComponent('Unknown section.'));
      }
      // What could not be stored as it was typed is refused in words, and nothing is written.
      const problem = securityProblem(next);
      if (problem !== null) return reply.redirect(`${PAGE}?error=` + encodeURIComponent(problem));
      await security.save(next, actor);
      return reply.redirect(`${PAGE}?saved=1`);
    } catch (err) {
      const msg = failureText('saving the security settings', err);
      return reply.redirect(`${PAGE}?error=` + encodeURIComponent(msg));
    }
  });

  // --- Credential management ---
  app.post<{ Params: { id: string } }>('/security/passkey/:id/rename', async (req, reply) => {
    const id = Number.parseInt(req.params.id, 10);
    const name =
      typeof (req.body as Record<string, unknown>)?.['name'] === 'string'
        ? ((req.body as Record<string, unknown>)['name'] as string)
        : '';
    if (Number.isInteger(id) && (await renameCredential(db, id, name))) {
      await writeAudit(
        db,
        req.session?.username ?? 'unknown',
        'passkey.rename',
        `credential:${id}`,
        { name },
      );
    }
    return reply.redirect(`${PAGE}#passkeys`);
  });

  app.post<{ Params: { id: string } }>('/security/passkey/:id/delete', async (req, reply) => {
    const id = Number.parseInt(req.params.id, 10);
    if (Number.isInteger(id) && (await deleteCredential(db, id))) {
      await writeAudit(
        db,
        req.session?.username ?? 'unknown',
        'passkey.revoke',
        `credential:${id}`,
        null,
      );
    }
    return reply.redirect(`${PAGE}#passkeys`);
  });

  // --- TOTP enrollment ---
  app.post('/security/totp/enroll', async (req, reply) => {
    const secret = newTotpSecret();
    await setTotpSecret(db, secret);
    const uri = totpKeyUri(secret, ctx.adminCfg.adminUsername, 'CIND3R3LLA');
    const dataUrl = await qrcode.toDataURL(uri, { margin: 1, width: 200 });
    await writeAudit(db, req.session?.username ?? 'unknown', 'security.totp_enroll', 'totp', null);
    return reply.redirect(`${PAGE}?totp=` + encodeURIComponent(dataUrl) + '#totp-confirm');
  });

  app.post('/security/totp/enable', async (req, reply) => {
    const token =
      typeof (req.body as Record<string, unknown>)?.['token'] === 'string'
        ? ((req.body as Record<string, unknown>)['token'] as string)
        : '';
    const t = await getTotp(db);
    if (!t || !verifyTotp(t.secret, token)) {
      return reply.redirect(
        `${PAGE}?error=` +
          encodeURIComponent('That code is not right. The authenticator app was not switched on.'),
      );
    }
    await setTotpEnabled(db, true);
    await writeAudit(db, req.session?.username ?? 'unknown', 'security.totp_enable', 'totp', null);
    return reply.redirect(`${PAGE}?saved=1`);
  });

  app.post('/security/totp/disable', async (req, reply) => {
    await setTotpEnabled(db, false);
    await writeAudit(db, req.session?.username ?? 'unknown', 'security.totp_disable', 'totp', null);
    return reply.redirect(`${PAGE}?saved=1`);
  });

  // --- Sessions ---
  app.post('/security/logout-others', async (req, reply) => {
    if (req.session) {
      const n = await ctx.sessions.destroyOthers(req.session.sessionId);
      await writeAudit(db, req.session.username, 'security.logout_others', `count:${n}`, null);
    }
    return reply.redirect(`${PAGE}#sessions`);
  });
}
