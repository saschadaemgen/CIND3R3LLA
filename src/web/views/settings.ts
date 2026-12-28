/**
 * System, Settings: the settings that apply at once, and the ones that are read at start.
 *
 * The live ones are saved to `settings`, applied without a restart, and audited. What is read
 * at start is shown and cannot be edited here; a secret is never rendered, not even masked.
 */

import type { FastifyInstance } from 'fastify';
import { redactConfig } from '../../config.js';
import { writeAudit } from '../../db/audit.js';
import { SETTING_DEFS, liveSettingDefaults } from '../../settings/service.js';
import { escapeHtml, html, page, raw, type SafeHtml } from '../html.js';
import { ACCENT_PRESETS, DEFAULT_ACCENT, accentRefusal, parseAccent } from '../panel/accent.js';
import type { ViewContext } from '../server.js';
import { renderSlots } from '../panel/slots.js';
import { factList, field, flash, pageHead, row, section, type Control } from './ui.js';
import { failureText } from '../failure.js';

const LOG_LEVELS = [
  ['error', 'Errors only'],
  ['warn', 'Errors and warnings'],
  ['info', 'What she does, in outline'],
  ['debug', 'Everything, for finding a fault'],
] as const;

const GROUPS: { id: 'logs' | 'files' | 'holds'; title: string; purpose: string }[] = [
  { id: 'logs', title: 'Log', purpose: 'How much the running process writes down about what it does.' },
  {
    id: 'files',
    title: 'Files from members',
    purpose: 'How long a picture, video or file may take to arrive before it counts as lost.',
  },
  {
    id: 'holds',
    title: 'Reports of illegal content',
    purpose: 'How long a report keeps an item from being deleted while you look at it.',
  },
];

const TICK = html`<svg class="bi" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12.5l5 5L19 7" /></svg>`;

/** Look: the panel's accent colour (CCB-S6-042). The script shows a choice at once, saving keeps it. */
function lookSection(csrf: string, now: string): SafeHtml {
  const def = SETTING_DEFS.find((d) => d.key === 'panelAccent');
  const preset = ACCENT_PRESETS.find((p) => p.value === now);
  const swatch = (value: string, cls: string, label: string, checked: boolean): SafeHtml =>
    html`<label class="ac"
      ><input type="radio" name="panelAccent" value="${value}" data-default="${DEFAULT_ACCENT}" ${checked ? raw('checked') : ''} data-ctl="panelAccent" /><span
        class="ac-s ${cls}"
        >${TICK}</span
      ><span class="ac-n">${label}</span></label
    >`;
  return section({
    title: 'Look',
    id: 'look',
    purpose: 'How this panel looks. The public streams and the website have colours of their own and do not change.',
    scope: 'This panel',
    form: { action: '/settings', csrf },
    rows: [
      row({
        label: def?.label ?? 'Accent colour',
        id: 's-panelaccent',
        hint: def?.help,
        control: {
          name: 'panelAccent',
          wide: true,
          changed: now !== DEFAULT_ACCENT,
          defaultText: ACCENT_PRESETS[0]?.label ?? DEFAULT_ACCENT,
          html: html`<div class="acs" role="radiogroup" aria-label="Accent colour" data-accent-choice>
            ${ACCENT_PRESETS.map((p) => swatch(p.value, `ac-${p.id}`, p.label, p === preset))}
            ${swatch('own', 'ac-own', 'My own', preset === undefined)}
          </div>`,
        },
      }),
      row({
        label: 'A colour of your own',
        id: 's-panelaccentown',
        hint: 'Used when "My own" is chosen. Written as # and six digits or letters from A to F. One that cannot be read on black, or that looks like the amber of a warning, is refused.',
        control: html`<span class="fw ac-code"
            ><input
              class="fd"
              type="text"
              name="panelAccentOwn"
              value="${preset === undefined ? now : ''}"
              maxlength="7"
              placeholder="#45BDD1"
              autocomplete="off"
              spellcheck="false"
              aria-label="A colour of your own"
              data-ctl="panelAccentOwn" /></span
          ><input class="st-colour ac-pick" type="color" value="${escapeHtml(now.toLowerCase())}" aria-label="Pick the colour" data-accent-pick />
          <span class="rwn" role="status" data-accent-why></span>`,
        free: true,
      }),
    ],
  });
}

export function registerSettings(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { saved?: string; error?: string } }>('/system/settings', async (req, reply) => {
    const live = ctx.settings.get();
    const defaults = liveSettingDefaults(ctx.cfg.logLevel);
    const csrf = req.session?.csrfToken ?? '';

    const control = (def: (typeof SETTING_DEFS)[number]): Control => {
      if (def.key === 'logLevel') {
        return field.select('logLevel', live.logLevel, LOG_LEVELS, { def: defaults.logLevel });
      }
      return field.number(def.key, Number(live[def.key]), {
        def: Number(defaults[def.key]),
        ...(def.min !== undefined ? { min: def.min } : {}),
        ...(def.max !== undefined ? { max: def.max } : {}),
        ...(def.unit ? { unit: def.unit } : {}),
      });
    };
    const rowFor = (def: (typeof SETTING_DEFS)[number]): SafeHtml =>
      row({ label: def.label, hint: def.help, control: control(def) });

    const sections = GROUPS.map((group) => {
      const defs = SETTING_DEFS.filter((d) => d.group === group.id);
      return section({
        title: group.title,
        purpose: group.purpose,
        scope: 'all',
        form: { action: '/settings', csrf },
        rows: defs.filter((d) => !d.advanced).map(rowFor),
        advanced: defs.filter((d) => d.advanced).map(rowFor),
      });
    });

    const look = lookSection(csrf, live.panelAccent);

    const boot = redactConfig(ctx.cfg);
    const atStart = section({
      title: 'Read at start',
      id: 'at-start',
      purpose:
        'Set in the environment of the service and read once when it starts. To change one, edit the environment file on the host and restart. Secrets are never shown here.',
      scope: 'all',
      body: html`<div class="cb">
        ${factList([
          ['Name of the first bot', boot['botDisplayName'] ?? ''],
          ['Chat database', boot['simplexDbPrefix'] ?? ''],
          ['Folder for incoming files', boot['simplexFilesFolder'] ?? ''],
          ['Group she is limited to', boot['groupName'] ?? ''],
          ['Folder for stored media', boot['mediaRoot'] ?? ''],
          ['Archive database', boot['databaseUrl'] ?? ''],
          ['This panel listens on', `127.0.0.1:${String(ctx.adminCfg.adminPort)}, behind the web server`],
          ['Public address', ctx.adminCfg.publicOrigin],
          ['Break-glass user name', ctx.adminCfg.adminUsername],
          ['Break-glass password', 'Stored as a hash in the environment. Never shown.'],
          ['Session secret', 'Set in the environment. Never shown.'],
        ])}
      </div>`,
    });

    reply.type('text/html');
    return page({
      title: 'Settings',
      active: 'system:settings',
      csrfToken: csrf,
      body: html`${pageHead('system:settings')}${flash(req.query)}${look}${sections}${await renderSlots(ctx, 'system:settings', req)}${atStart}`,
    });
  });

  // Whether a colour can be the accent, asked while one is being chosen. The rule stands in
  // `panel/accent.ts` and nowhere else; saving asks it again.
  app.get<{ Querystring: { c?: string } }>('/system/settings/accent', (req, reply) =>
    reply.send({ why: accentRefusal(req.query.c ?? '') }),
  );

  app.post('/settings', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    // One setting as `key` and `value`, or any number of them under their own names.
    const changes: [string, string][] = [];
    if (typeof body['key'] === 'string') {
      changes.push([body['key'], typeof body['value'] === 'string' ? body['value'] : '']);
    } else {
      for (const def of SETTING_DEFS) {
        let value = body[def.key];
        const own = body['panelAccentOwn'];
        // A colour typed beside a choice that was not touched is meant as well; a script ticks "My own".
        const typed = typeof own === 'string' && own.trim() !== '' && value === ctx.settings.get().panelAccent;
        if (def.key === 'panelAccent' && (value === 'own' || typed)) {
          // Capitals before the comparison below, or the same colour would count as a change.
          value = typeof own === 'string' ? (parseAccent(own.trim()) ?? own) : '';
        }
        if (typeof value === 'string') changes.push([def.key, value]);
      }
    }
    if (changes.length === 0) {
      return reply.redirect(`/system/settings?error=${encodeURIComponent('No setting was sent.')}`);
    }

    const before = ctx.settings.get() as unknown as Record<string, unknown>;
    try {
      for (const [key, value] of changes) {
        // A value that is not changed is not written and not audited.
        if (String(before[key]) === value.trim()) continue;
        const applied = await ctx.settings.set(key, value);
        await writeAudit(ctx.db, req.session?.username ?? 'unknown', 'settings.update', `setting:${key}`, {
          value: applied,
        });
      }
      return reply.redirect('/system/settings?saved=1');
    } catch (err) {
      const message = failureText('saving a setting', err);
      return reply.redirect(`/system/settings?error=${encodeURIComponent(message)}`);
    }
  });
}
