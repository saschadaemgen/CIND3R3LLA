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
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { renderSlots } from '../panel/slots.js';
import { factList, field, flash, pageHead, row, section, type Control } from './ui.js';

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
      body: html`${pageHead('system:settings')}${flash(req.query)}${sections}${await renderSlots(ctx, 'system:settings', req)}${atStart}`,
    });
  });

  app.post('/settings', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    // One setting as `key` and `value`, or any number of them under their own names.
    const changes: [string, string][] = [];
    if (typeof body['key'] === 'string') {
      changes.push([body['key'], typeof body['value'] === 'string' ? body['value'] : '']);
    } else {
      for (const def of SETTING_DEFS) {
        const value = body[def.key];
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
      const message = err instanceof Error ? err.message : 'Invalid value.';
      return reply.redirect(`/system/settings?error=${encodeURIComponent(message)}`);
    }
  });
}
