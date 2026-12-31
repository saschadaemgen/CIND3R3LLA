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
 * There are two databases holding what is said in the rooms: the archive's, and SimpleX's own
 * beside it. What is emptied in the first is deleted in the second (CCB-S6-072), and the page
 * says when, how many, what was left and why, and what else still holds it for a while. SimpleX's
 * own time limit is not offered: it takes public posts with the rest. Where one is on, it is shown
 * with what it does and a way to switch it off.
 */

import type { FastifyInstance } from 'fastify';
import type { ViewContext } from '../server.js';
import { html, page, type SafeHtml } from '../html.js';
import { readFaces, withFace } from '../panel/faces.js';
import { actionForm, field, fmtDate, notice, pageHead, row, section, statusTile, statusTiles, table, tag } from './ui.js';
import {
  DEFAULT_RETENTION,
  PRIVATE_DAYS,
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
import { lastCoreTidy, waitingInCore } from '../../archive/core-tidy.js';
import { coreTidyPending, enqueueCoreTidy } from '../../queue/jobs/core-tidy.js';
import {
  readCoreRetention,
  readGroupTimers,
  runtimeAdminAvailable,
  setCoreRetention,
} from '../../bot/runtime/admin-actions.js';
import { writeAudit } from '../../db/audit.js';
import { log } from '../../log.js';
import { failureText } from '../failure.js';

/** A length of time as people say it. SimpleX counts in seconds. */
function inWords(seconds: number): string {
  const units: [number, string][] = [[86_400, 'day'], [3_600, 'hour'], [60, 'minute'], [1, 'second']];
  const [size, name] = units.find(([u]) => seconds % u === 0 && seconds >= u) ?? [1, 'second'];
  const n = seconds / size;
  return `${String(n)} ${name}${n === 1 ? '' : 's'}`;
}

const PRIVATE_LABELS: Record<number, string> = { 0: 'For ever', 7: 'One week', 30: 'One month', 90: 'Three months' };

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

  app.get<{ Querystring: { saved?: string; started?: string; error?: string; swept?: string } }>(
    RETENTION,
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const settings = await getRetentionSettings(db);
      const cutoff = cutoffFor(settings.hours, new Date());
      const waiting = await sweepableCount(db, cutoff);
      const tombstones = await tombstoneCount(db);
      const lastSwept = await lastSweptAt(db);
      const nextRun = nextMidnight(new Date());
      const { waiting: inSimplex, kept } = await waitingInCore(db);
      const running = runtimeAdminAvailable();
      const timers = running ? await readGroupTimers() : { timers: [], failed: [] };
      const faces = await readFaces(db);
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
          ${settings.core && inSimplex === 0
            ? html`<p>That holds for the archive and for SimpleX's own copy on this machine. Backups keep it for a while, see the end of this page.</p>`
            : html`<p data-core-missing>
                ${tag('not yet everywhere', 'warn')} That holds for the archive. ${settings.core
                  ? html`SimpleX may still hold ${String(inSimplex)} of these messages; they are deleted there the next night.`
                  : html`SimpleX keeps a copy of its own until <a class="tb" href="#core">Delete emptied messages in SimpleX</a> is switched on.`}
              </p>`}
          <p>
            A removed message keeps its outline: which room, which member id, when, and what kind of thing it
            was. It keeps nothing it said: no text, no link, no picture, and the file is removed from disk.
            It keeps no readable name either, but a fingerprint of the name shown at that time, made with a
            secret of this installation. By it a name is still recognised when somebody writes it, so that
            nobody is taken for somebody else, named to a model outside or looked up on the web. That outline is what lets moderation counts, deletion records and recording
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

      const pending = await coreTidyPending(db);
      const last = await lastCoreTidy(db);
      const limited = core.ok.filter((c) => c.seconds !== 0);
      const button = (what: 'count' | 'delete'): SafeHtml =>
        actionForm({
          action: '/retention/core/now',
          csrf,
          fields: { what },
          label: what === 'count' ? 'Look now' : 'Delete them now',
          ...(what === 'count'
            ? {}
            : {
                tone: 'danger' as const,
                confirm: {
                  ask: 'Delete the emptied messages in SimpleX now? Only on this machine. This cannot be undone.',
                  yes: 'Yes, delete them',
                  done: 'Started',
                },
              }),
        });
      const coreSection = section({
        title: "SimpleX's own copy",
        id: 'core',
        purpose:
          'SimpleX, the chat program she runs on, keeps a database of its own on this machine. With the switch on, what is emptied here is deleted there as well, message by message, with its earlier versions and its reactions. Only on this machine: nothing is sent to a group, and no phone changes.',
        scope: 'all',
        form: { action: '/retention/core', csrf },
        rows: [
          row({
            label: 'Delete emptied messages in SimpleX',
            id: 'core-delete',
            hint: 'Once a night, right after the emptying. Her answers that were emptied with them go too. What is public, waits for an answer, was reported, was decided on or is held as evidence is never among them.',
            control: field.toggle('core', settings.core, { value: 'yes', def: DEFAULT_RETENTION.core }),
          }),
          row({
            label: 'SimpleX keeps private chats with her for',
            id: 'core-private',
            hint: 'Chats of one person with her, and no others: not a group, not a channel, and not what a member writes to the admins inside a group. A shorter time takes effect the next night, and what is older is then gone for good.',
            control: field.select(
              'privateDays',
              String(settings.privateDays),
              PRIVATE_DAYS.map((d): [string, string] => [String(d), PRIVATE_LABELS[d] ?? `${String(d)} days`]),
              { def: String(DEFAULT_RETENTION.privateDays) },
            ),
          }),
        ],
        body: html`<div class="cb pb-prose" data-core-state>
          ${pending ? html`<p>${tag('at work', 'on')} She is looking through SimpleX. Load this page again in a moment.</p>` : ''}
          <p>
            ${inSimplex === 0
              ? 'No emptied message is left to be looked for in SimpleX.'
              : html`<strong>${String(inSimplex)}</strong> emptied message${inSimplex === 1 ? '' : 's'} may still be in SimpleX.`}
            ${kept > 0 ? html` ${String(kept)} more stay there, because they were reported, decided on, are held or wait for an answer.` : ''}
          </p>
          ${last === null
            ? ''
            : html`<p class="mut">
                Last time, ${fmtDate(last.at)}:
                ${last.messages === 'leave'
                  ? 'only the private chats.'
                  : `${String(last.looked)} looked for, ${String(last.found)} found, ${last.messages === 'count' ? 'none deleted because it was only a look' : `${String(last.deleted)} deleted`}.`}
                ${last.otherMessage > 0 ? ` ${String(last.otherMessage)} left alone: SimpleX has another message under that number.` : ''}
                ${last.refused > 0 ? ` ${String(last.refused)} not deleted: SimpleX refused or did not answer.` : ''}
                ${last.privateChats > 0 ? ` ${String(last.privateChats)} private chats have their limit.` : ''}
              </p>`}
        </div>`,
      });
      const coreNow = section({
        title: 'Look, or delete, now',
        id: 'core-now',
        purpose: 'The same as at night, at once. Looking changes nothing.',
        scope: 'all',
        rows: [
          row({ label: 'How many are still there', id: 'core-look', hint: 'Asks SimpleX about each emptied message.', ...(running ? { control: button('count'), free: true } : { blocked: 'She is not running, so SimpleX cannot be asked.' }) }),
          row({ label: 'Delete them in SimpleX', id: 'core-now-delete', hint: 'Whether the switch above is on or off.', ...(running ? { control: button('delete'), free: true } : { blocked: 'She is not running, so nothing can be deleted there.' }) }),
          ...limited.map((c) =>
            row({
              label: `${c.displayName}: a time limit of SimpleX itself is on (${inWords(c.seconds)})`,
              hint: 'It deletes every message older than that, the public ones as well. After that no reaction to them is counted, and a moderator who deletes one does not reach the stream. Switch it off: the emptied messages are deleted above, and only those.',
              control: actionForm({ action: '/retention/core/limit-off', csrf, label: 'Switch it off' }),
              free: true,
            }),
          ),
          ...core.failed.map((f) => row({ label: `${f.displayName}: SimpleX did not say whether it has a time limit`, hint: 'Load the page again. If it stays, the server log has the reason.', control: tag('could not be read', 'warn'), free: true })),
        ],
      });
      const holds = section({
        title: 'What still holds it for a while',
        id: 'holds',
        purpose: 'Where emptied content can still be after a night.',
        scope: 'all',
        body: html`<div class="cb pb-prose">
          <p>
            <strong>The backups.</strong> One is made every night, encrypted, and up to 14 are kept. Content that was
            emptied is still in the older ones until they have been replaced.
          </p>
          <p>
            <strong>Answers that quote it.</strong> SimpleX keeps the quoted words with the message that quotes them.
            They go when that message goes.
          </p>
        </div>`,
      });
      const timed = section({
        title: 'Groups with disappearing messages',
        id: 'timers',
        purpose:
          'Set by the owner of the group in SimpleX. When the time is up, the message goes from every phone and from SimpleX on this machine. What is public stays in the stream until its author withdraws it, with its files and the reactions it had.',
        scope: 'all',
        body: !running
          ? html`<div class="cb mut">She is not running, so SimpleX cannot be asked.</div>`
          : timers.timers.length === 0
            ? html`<div class="cb mut">${timers.failed.length > 0 ? 'SimpleX did not answer. Load the page again.' : 'None of her groups has them switched on.'}</div>`
            : html`${table(
                ['Group', 'Messages disappear after'],
                timers.timers.map((t) => html`<tr><td class="pb-strong">${withFace(faces.group([t.groupId], t.name, true), t.name)}</td><td>${inWords(t.seconds)}</td></tr>`),
                420,
              )}
              <div class="cb mut">Once the time is up, new reactions to a public post are no longer counted, because SimpleX no longer has the message.</div>`,
      });

      const said = req.query.error
        ? notice('warn', 'That did not work', req.query.error)
        : req.query.swept
          ? notice('ok', `${req.query.swept} message(s) now hold no content.`)
          : req.query.started
            ? notice('ok', 'Started. The numbers below change in a moment.')
          : req.query.saved
            ? notice('ok', 'Saved')
            : '';

      reply.type('text/html');
      return page({
        title: 'Retention',
        active: 'publishing:retention',
        csrfToken: csrf,
        body: html`${pageHead('publishing:retention', { tab: 'messages' })}${said}${what}${tiles}${automatic}${now}${coreSection}${coreNow}${timed}${holds}`,
      });
    },
  );

  /* ── actions ──────────────────────────────────────────────────────────────── */

  app.post<{ Body: Record<string, unknown> }>('/retention/settings', async (req, reply) => {
    const hours = Number.parseInt(bodyStr(req.body, 'hours'), 10);
    const enabled = bodyStr(req.body, 'enabled') === 'yes';
    const saved = await saveRetentionSettings(db, {
      ...(await getRetentionSettings(db)),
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
    const saved = await saveRetentionSettings(db, {
      ...(await getRetentionSettings(db)),
      core: bodyStr(req.body, 'core') === 'yes',
      privateDays: Number.parseInt(bodyStr(req.body, 'privateDays'), 10) || 0,
    });
    await writeAudit(db, req.session?.username ?? 'unknown', 'retention.core', 'simplex', {
      core: saved.core,
      privateDays: saved.privateDays,
    });
    return reply.redirect(`${RETENTION}?saved=1`);
  });

  app.post<{ Body: Record<string, unknown> }>('/retention/core/now', async (req, reply) => {
    const what = bodyStr(req.body, 'what') === 'delete' ? 'delete' : 'count';
    await enqueueCoreTidy(db, what);
    await writeAudit(db, req.session?.username ?? 'unknown', `retention.core.${what}`, 'simplex', {});
    return reply.redirect(`${RETENTION}?started=1#core`);
  });

  app.post('/retention/core/limit-off', async (req, reply) => {
    const result = await setCoreRetention(0);
    await writeAudit(db, req.session?.username ?? 'unknown', 'retention.core.limit-off', 'simplex', {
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
