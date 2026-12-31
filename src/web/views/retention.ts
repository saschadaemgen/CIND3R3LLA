/**
 * Publishing, Retention, Messages (CCB-S5-054, D-240; its place and look CCB-S6-035).
 *
 * What the archive stops keeping, and when. Its own page rather than a card on Capture,
 * because it holds a DECISION rather than a status: three controls that between them
 * settle how long two different databases hold content nobody consented to. D-235's
 * second question is the test - could a customer do the thing this page is for without
 * already knowing where everything else lives - and a retention control tucked under a
 * page about which bot records which room fails it.
 *
 * ── THE ONE SENTENCE THIS PAGE EXISTS TO MAKE TRUE ───────────────────────────
 *
 *     The content is gone. The fact that a message existed is not.
 *
 * It is printed on the page, in those words, because the operator has to be able to
 * repeat it to somebody who asks - and because it is the honest description of a
 * tombstone, which is neither "deleted" nor "kept".
 *
 * ── BOTH COPIES, ON ONE PAGE ─────────────────────────────────────────────────
 *
 * There are two databases holding everything said in his rooms: the archive's Postgres,
 * and the SimpleX core's own SQLite beside it. A page that swept one and said nothing
 * about the other would be a page that let him believe the promise was kept. So the core
 * control is here, on the same page, showing what the core is set to RIGHT NOW by asking
 * it rather than by remembering what we last sent.
 */

import type { FastifyInstance } from 'fastify';
import type { ViewContext } from '../server.js';
import { html, page, raw } from '../html.js';
import { asks } from '../panel/ask.js';
import { actionForm, field, fmtDate, notice, pageHead, row, section, statusTile, statusTiles, table, tag } from './ui.js';
import {
  DEFAULT_RETENTION,
  RETENTION_MAX_HOURS,
  RETENTION_MIN_HOURS,
  cutoffFor,
  getRetentionSettings,
  lastSweptAt,
  nextMidnight,
  saveRetentionSettings,
  sweepUnconsented,
  sweepableCount,
  tombstoneCount,
} from '../../archive/retention.js';
import {
  readCoreRetention,
  runtimeAdminAvailable,
  setCoreRetention,
} from '../../bot/runtime/admin-actions.js';
import { writeAudit } from '../../db/audit.js';
import { log } from '../../log.js';
import { failureText } from '../failure.js';

/**
 * The core's own vocabulary, from `ciTTL` in `Commands.hs` (D-209).
 *
 * Not our own scale of numbers: these are the five values the core itself names, so the
 * operator's choice maps exactly onto what SimpleX understands, and there is no arithmetic
 * between the label and the command.
 */
const CORE_TTL_CHOICES: { seconds: number; label: string }[] = [
  { seconds: 0, label: 'For ever (no expiry)' },
  { seconds: 86_400, label: 'One day' },
  { seconds: 7 * 86_400, label: 'One week' },
  { seconds: 30 * 86_400, label: 'One month' },
  { seconds: 365 * 86_400, label: 'One year' },
];

function describeCoreTtl(seconds: number): string {
  const match = CORE_TTL_CHOICES.find((c) => c.seconds === seconds);
  if (match) return match.label;
  // A value we did not offer is a value somebody set elsewhere. Say the number rather than
  // rounding it to the nearest thing on our list, which would misreport the core's state.
  return `${String(seconds)} seconds`;
}

/** The bounds the operator may pick, in the units he thinks in. */
const BOUND_CHOICES: { hours: number; label: string }[] = [
  { hours: RETENTION_MIN_HOURS, label: '24 hours' },
  { hours: 3 * 24, label: '3 days' },
  { hours: 7 * 24, label: '7 days' },
  { hours: 14 * 24, label: '14 days' },
  { hours: 30 * 24, label: '30 days' },
  { hours: 90 * 24, label: '90 days' },
  { hours: 180 * 24, label: '180 days' },
  { hours: RETENTION_MAX_HOURS, label: '1 year' },
];

function bodyStr(body: unknown, key: string): string {
  const v = (body as Record<string, unknown> | null)?.[key];
  return typeof v === 'string' ? v : '';
}

/** Where this page is read. Its forms still post to `/retention/...`. */
const RETENTION = '/publishing/retention';

export function registerRetentionPage(app: FastifyInstance, ctx: ViewContext): void {
  const { db } = ctx;

  app.get<{ Querystring: { saved?: string; error?: string; swept?: string } }>(
    RETENTION,
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const settings = await getRetentionSettings(db);
      const cutoff = cutoffFor(settings.hours, new Date());
      const waiting = await sweepableCount(db, cutoff);
      const tombstones = await tombstoneCount(db);
      const lastSwept = await lastSweptAt(db);
      const nextRun = nextMidnight(new Date());
      const running = runtimeAdminAvailable();
      const core = running
        ? await readCoreRetention()
        : { ok: [], failed: [] as { displayName: string; error: string }[] };

      const what = section({
        title: 'What is removed, and what stays',
        id: 'what',
        purpose:
          'Publishing has always needed consent. Keeping did not: everything said in a room was kept, whether its author had agreed to anything or not. This page ends that.',
        scope: 'all',
        body: html`<div class="cb pb-prose">
          <p class="pb-say">The content is gone. The fact that a message existed is not.</p>
          <p>
            A removed message keeps its outline: which room, which member id, the name shown at that time,
            when, and what kind of thing it was. It keeps nothing it said: no text, no link, no picture, and
            the file is removed from disk. That outline is what lets moderation counts, deletion records and recording
            stay correct.
          </p>
          <p>
            Only messages from members who have <strong>never touched consent at all</strong> are removed:
            never agreed, never withdrew, never hid or restored anything. A member who has ever dealt with it
            keeps everything, in whatever state they chose. Nothing published is ever touched, and nothing
            removed could ever have become public: agreeing only publishes what is said afterwards.
          </p>
        </div>`,
      });

      const tiles = statusTiles([
        statusTile('Waiting to be removed', String(waiting), 'Older than the limit, right now'),
        statusTile('Already removed', String(tombstones), 'Messages that hold no content any more'),
        statusTile(
          'Next run',
          settings.enabled ? 'Midnight' : 'Off',
          settings.enabled ? fmtDate(nextRun.toISOString()) : 'Nothing is being removed',
        ),
        statusTile('Last removed', lastSwept === null ? 'Never' : fmtDate(lastSwept), 'When a message last lost its content'),
      ]);

      const automatic = section({
        title: 'Messages nobody agreed to publish',
        id: 'messages',
        purpose:
          'How long the archive keeps what such a member said, and whether it is removed by itself. It ships switched off, so nothing is removed until you have read the number above and switched it on.',
        scope: 'all',
        form: { action: '/retention/settings', csrf },
        rows: [
          row({
            label: 'Remove them automatically',
            hint: 'Once a night, at midnight on this host, everything older than the limit below is removed. It does not run when she starts, so a restart never brings a removal forward.',
            control: field.toggle('enabled', settings.enabled, { value: 'yes', def: DEFAULT_RETENTION.enabled }),
          }),
          row({
            label: 'Keep them for',
            hint: '24 hours is the shortest. Her memory of the chat never looks back further than 12 hours, so nothing she does needs more. Choose longer if you want time to look at what arrived.',
            control: field.select(
              'hours',
              String(settings.hours),
              BOUND_CHOICES.map((c): [string, string] => [String(c.hours), c.label]),
              { def: String(DEFAULT_RETENTION.hours) },
            ),
          }),
        ],
      });

      const now = section({
        title: 'Remove now',
        id: 'now',
        purpose: 'One run at once, with the limit that is saved above, whether automatic removal is on or off.',
        scope: 'all',
        rows: [
          row({
            label: `${String(waiting)} message${waiting === 1 ? ' is' : 's are'} older than the limit`,
            id: 'remove-now',
            hint:
              waiting === 0
                ? 'Nothing is older than the limit right now, so a run would remove nothing.'
                : 'Their content is removed and their files are deleted from disk. This cannot be undone.',
            control: actionForm({
              action: '/retention/sweep',
              csrf,
              label: `Remove now (${String(waiting)} message${waiting === 1 ? '' : 's'})`,
              tone: 'danger',
              confirm: {
                ask: `Remove the content of ${String(waiting)} message${waiting === 1 ? '' : 's'} now? This cannot be undone.`,
                yes: waiting === 1 ? 'Yes, remove it' : 'Yes, remove them',
                done: 'Removed',
              },
            }),
            free: true,
          }),
        ],
      });

      const coreSelected = core.ok[0]?.seconds;
      const coreSection = section({
        title: "The chat core's own copy",
        id: 'core',
        purpose: html`SimpleX, the chat program she runs on, keeps its own full copy of every room on this
          machine, and by default for ever. It also keeps the text of messages members have
          <strong>deleted</strong>: a delete older than 78 hours is refused outright, and a normal delete marks
          the item and does not empty it. Removing from the archive and leaving this would keep the promise in
          one database and break it in the one beside it.`,
        scope: 'all',
        rows: [
          row({
            label: 'The chat core keeps messages for',
            id: 'core-keeps',
            hint: html`One answer for the whole machine, not one per bot.
              <strong>This takes effect immediately, not just from now on.</strong> A shorter time makes the
              core delete everything already older than it, at once, for every bot on this host. There is no
              undo and no export first.`,
            ...(running
              ? {
                  control: html`<form method="post" action="/retention/core" class="pb-inline">
                    <input type="hidden" name="_csrf" value="${csrf}" />
                    <span class="fw"
                      ><select name="seconds" class="fd" aria-label="The chat core keeps messages for">
                        ${CORE_TTL_CHOICES.map(
                          (c) =>
                            html`<option value="${String(c.seconds)}" ${coreSelected === c.seconds ? raw('selected') : ''}>
                              ${c.label}
                            </option>`,
                        )}
                      </select></span
                    >
                    <button
                      type="submit"
                      class="bt b3"
                      ${asks({
                        ask: 'Apply this to every bot? Everything in the chat core that is already older is deleted at once.',
                        yes: 'Yes, apply it',
                        done: 'Applied',
                      })}
                    >
                      Apply to every bot
                    </button>
                  </form>`,
                  free: true,
                }
              : {
                  blocked:
                    'She is not running, so the chat core cannot be asked what it keeps. Start her to see and change this.',
                }),
          }),
        ],
        body: running
          ? table(
              ['Bot', 'Its core keeps messages for', ''],
              [
                ...core.ok.map(
                  (c) => html`<tr>
                    <td class="pb-strong">${c.displayName}</td>
                    <td>${describeCoreTtl(c.seconds)}</td>
                    <td class="mut">${c.seconds === 0 ? 'keeps everything' : 'deletes what is older'}</td>
                  </tr>`,
                ),
                ...core.failed.map(
                  (f) => html`<tr>
                    <td class="pb-strong">${f.displayName}</td>
                    <td>${tag('could not be read', 'warn')}</td>
                    <td class="mut">${f.error}</td>
                  </tr>`,
                ),
              ],
              480,
            )
          : html``,
      });

      const said = req.query.error
        ? notice('warn', 'That did not work', req.query.error)
        : req.query.swept
          ? notice('ok', `${req.query.swept} message(s) now hold no content.`)
          : req.query.saved
            ? notice('ok', 'Saved')
            : '';

      reply.type('text/html');
      return page({
        title: 'Retention',
        active: 'publishing:retention',
        csrfToken: csrf,
        body: html`${pageHead('publishing:retention', { tab: 'messages' })}${said}${what}${tiles}${automatic}${now}${coreSection}`,
      });
    },
  );

  /* ── actions ──────────────────────────────────────────────────────────────── */

  app.post<{ Body: Record<string, unknown> }>('/retention/settings', async (req, reply) => {
    const hours = Number.parseInt(bodyStr(req.body, 'hours'), 10);
    const enabled = bodyStr(req.body, 'enabled') === 'yes';
    const saved = await saveRetentionSettings(db, {
      enabled,
      hours: Number.isFinite(hours) ? hours : DEFAULT_RETENTION.hours,
    });
    await writeAudit(db, req.session?.username ?? 'unknown', 'retention.settings', 'archive', {
      enabled: saved.enabled,
      hours: saved.hours,
    });
    return reply.redirect(`${RETENTION}?saved=1`);
  });

  app.post<{ Body: Record<string, unknown> }>('/retention/sweep', async (req, reply) => {
    const settings = await getRetentionSettings(db);
    const cutoff = cutoffFor(settings.hours, new Date());
    try {
      // The same transaction discipline as the timer: paths are read, the rows are cleared
      // and the bytes unlinked together, so a failure leaves the content intact rather than
      // a tombstone standing over files nothing can find.
      const outcome = await ctx.transaction((tx) => sweepUnconsented(tx, ctx.cfg.mediaRoot, cutoff));
      await writeAudit(db, req.session?.username ?? 'unknown', 'retention.sweep', 'archive', {
        swept: outcome.swept,
        filesRemoved: outcome.filesRemoved,
        hours: settings.hours,
      });
      log.info('retention console: the operator swept by hand', {
        swept: outcome.swept,
        filesRemoved: outcome.filesRemoved,
      });
      return reply.redirect(`${RETENTION}?swept=${String(outcome.swept)}#now`);
    } catch (err) {
      const message = failureText('the retention sweep', err);
      return reply.redirect(`${RETENTION}?error=${encodeURIComponent(message)}`);
    }
  });

  app.post<{ Body: Record<string, unknown> }>('/retention/core', async (req, reply) => {
    const seconds = Number.parseInt(bodyStr(req.body, 'seconds'), 10);
    if (!Number.isFinite(seconds) || seconds < 0) {
      return reply.redirect(`${RETENTION}?error=Pick+a+time+first.`);
    }
    const result = await setCoreRetention(seconds);
    await writeAudit(db, req.session?.username ?? 'unknown', 'retention.core', 'simplex', {
      seconds,
      applied: result.applied,
      failed: result.failed.map((f) => f.displayName),
    });
    if (result.failed.length > 0) {
      // Partial is reported as partial. Every profile is attempted, and the ones that took it
      // are named beside the ones that did not, because "applied" over a host where one core
      // refused is the shape that leaves an unswept copy nobody knows about.
      const failed = result.failed.map((f) => `${f.displayName}: ${f.error}`).join('; ');
      return reply.redirect(
        `${RETENTION}?error=${encodeURIComponent(
          `Applied to ${String(result.applied.length)} bot(s), and not to: ${failed}`,
        )}`,
      );
    }
    return reply.redirect(`${RETENTION}?saved=1`);
  });
}
