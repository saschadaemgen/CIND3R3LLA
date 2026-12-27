/**
 * System, Backups (CCB-S4-014 Stage 1, D-120; rebuilt in sections under CCB-S6-035).
 * READ PLUS TRIGGER ONLY.
 *
 * THE HARD RULE OF THIS PAGE: it renders nothing it cannot actually observe. The web
 * process runs as the unprivileged `cinderella` user and cannot read
 * `/var/backups/cinderella` (0700 root), cannot read the journal, and cannot run
 * `systemctl list-timers`. Every figure below therefore comes from ONE artifact, the
 * JSON status file `backup.sh` writes on every exit path into the app's own state
 * directory. Where a fact is not in that file it is shown as unknown or as owned by the
 * unit, never invented.
 *
 * THE FIRST LINE ANSWERS THE ONE QUESTION the page is opened for: did the last backup
 * work. Whether there is a problem is decided by `backupProblem` in `panel/attention.ts`,
 * the same function Home asks, so the two can never disagree; this file only chooses the
 * heading over the sentence that function returns.
 *
 * There is deliberately NO schedule or retention editor. Editing those means a web
 * request rewriting a root-owned systemd unit, which is a privilege boundary that has to
 * be designed rather than improvised, and it is Stage 2's job. A control this page cannot
 * honestly back is not shipped as a disabled placeholder either: what the unit declares is
 * stated in sentences, on the Backups tab of Publishing, Retention
 * (`/publishing/retention/backups`, registered here because it is this file's knowledge),
 * and the Backups page says in one line where that is.
 */

import type { FastifyInstance } from 'fastify';

import {
  pendingRequestAgeMs,
  readBackupProgress,
  readBackupStatus,
  requestBackupRun,
  type BackupProgress,
  type BackupStatusResult,
} from '../../backup/status.js';
import { writeAudit } from '../../db/audit.js';
import { log } from '../../log.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import { backupProblem } from '../panel/attention.js';
import type { ViewContext } from '../server.js';
import { actionForm, factList, flash, fmtDate, linkButton, pageHead, row, section, table, tag } from './ui.js';

const PAGE = '/system/backups';
const KEPT_PAGE = '/publishing/retention/backups';

/** A request older than this that is still on disk was never picked up. */
const REQUEST_STALE_MS = 120_000;
/** A progress file untouched this long means the run died without running its trap. */
const PROGRESS_STALE_MS = 300_000;

/** The steps of a run, as `backup.sh` names them in its record. */
const STAGE_LABELS: Record<string, string> = {
  database: 'Archive database',
  media: 'Stored media',
  quarantine: 'Quarantine',
  'messaging-core': 'Chat core',
  env: 'Environment file',
  retention: 'Removing old backups',
};

const KIND_LABELS: Record<string, string> = {
  db: 'Archive database',
  media: 'Stored media',
  quarantine: 'Quarantine',
  core: 'Chat core',
  env: 'Environment file',
};

function bytes(n: number): string {
  if (n <= 0) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v).toString() : v.toFixed(1)} ${u[i] ?? 'B'}`;
}

/** How long ago, in the largest unit that reads well. Null when the time cannot be read. */
function ago(iso: string, now: number): string | null {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  if (minutes < 1) return 'less than a minute ago';
  if (minutes < 60) return `${String(minutes)} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${String(hours)} hour${hours === 1 ? '' : 's'} ago`;
  return `${String(Math.floor(hours / 24))} days ago`;
}

/**
 * THE FIRST LINE: worked, failed at which step, never ran, or how long ago.
 *
 * `backupProblem` decides whether anything is wrong and says what. Null from it means the
 * record shows a run that worked and is not overdue, and only then does this say so.
 */
function verdict(res: BackupStatusResult, running: boolean, now: number): SafeHtml {
  const says = backupProblem(res, now);
  const s = res.status;
  const also = running ? ' A backup is running right now; this line changes when it has finished.' : '';

  if (says !== null) {
    const kind = !s
      ? res.problem === 'unreadable' || res.problem === 'malformed'
        ? 'unreadable'
        : 'never'
      : s.result === 'failed'
        ? 'failed'
        : 'overdue';
    const title =
      kind === 'never'
        ? 'No backup has run yet'
        : kind === 'unreadable'
          ? 'The record of the last backup cannot be read'
          : kind === 'failed'
            ? 'The last backup failed'
            : 'The backup is overdue';
    const more =
      kind === 'never'
        ? ' A host shows this before the nightly timer has fired for the first time, and also when the timer is not switched on.'
        : kind === 'unreadable'
          ? ' That is a fault on the host worth fixing, not an empty state.'
          : kind === 'failed' && s
            ? ` It ended ${ago(s.finishedAt, now) ?? 'at a time the record does not give'}. Nothing after that step was saved in that run.`
            : '';
    return html`<div class="nb nb-warn" role="status" id="backup-verdict" data-backup-verdict="${kind}">
      <div class="nbm">
        <span class="nbt"><span class="dot" aria-hidden="true"></span><span>${title}</span></span>
        <span class="nbd">${says}${more}${also}</span>
      </div>
    </div>`;
  }

  const when = s ? ago(s.finishedAt, now) : null;
  return html`<div class="nb nb-ok" role="status" id="backup-verdict" data-backup-verdict="ok">
    <div class="nbm">
      <span class="nbt"><span>The last backup worked</span></span>
      <span class="nbd"
        >${when && s
          ? `It finished ${when}, on ${fmtDate(s.finishedAt)}.`
          : `It finished at ${s?.finishedAt || s?.stamp || 'a time the record does not give'}.`}
        ${s && s.warnings.length > 0
          ? `The run left ${String(s.warnings.length)} warning${s.warnings.length === 1 ? '' : 's'}, shown below.`
          : ''}${also}</span
      >
    </div>
  </div>`;
}

function lastRunSection(res: BackupStatusResult): SafeHtml {
  if (!res.status) {
    const explain =
      res.problem === 'never-run'
        ? 'No backup has recorded a result yet.'
        : res.problem === 'unreadable'
          ? 'The record exists and could not be read. That is a rights or path problem on the host.'
          : 'The record is not what backup.sh writes. Something else wrote to it.';
    return section({
      title: 'The last run',
      id: 'last-run',
      purpose: 'What the last run wrote down about itself.',
      scope: 'all',
      body: html`<div class="cb">
        <p>${explain}</p>
        <p class="mut sm">Looked in <code>${res.path}</code></p>
      </div>`,
    });
  }

  const s = res.status;
  const okay = s.result === 'ok';
  return section({
    title: 'The last run',
    id: 'last-run',
    purpose: 'What the last run wrote down about itself.',
    scope: 'all',
    body: html`<div class="cb">
        ${factList([
          ['Result', okay ? tag('worked', 'on') : tag('failed', 'warn')],
          ['Finished', s.finishedAt ? fmtDate(s.finishedAt) : s.stamp],
          ...(okay
            ? []
            : ([
                ['Stopped at the step', `${STAGE_LABELS[s.stage] ?? s.stage} (recorded as "${s.stage}")`],
                ['Exit code', String(s.exitCode)],
              ] as [string, string][])),
          ['Read from', html`<code>${res.path}</code>, which backup.sh writes at the end of every run, whether it worked or not.`],
        ])}
      </div>
      ${s.warnings.length > 0
        ? html`<div class="cb" id="run-warnings">
            <p class="sy-warn-h">Warnings from that run</p>
            <ul class="sy-warn">
              ${s.warnings.map((w) => html`<li>${w}</li>`)}
            </ul>
          </div>`
        : null}`,
  });
}

function archivesSection(res: BackupStatusResult): SafeHtml {
  if (!res.status) {
    return section({
      title: 'What is saved',
      id: 'archives',
      purpose: 'The newest file of each kind of data, as the last run counted them.',
      scope: 'all',
      body: html`<div class="cb mut">
        <p>
          Nothing to list until a run has recorded a result. The panel cannot look into
          <code>/var/backups/cinderella</code> itself: only root may read it, and the panel does not run
          as root, on purpose.
        </p>
      </div>`,
    });
  }
  const s = res.status;
  return section({
    title: 'What is saved',
    id: 'archives',
    purpose: 'The newest file of each kind of data, as the last run counted them.',
    scope: 'all',
    body: html`${table(
        ['Kind of data', 'Newest file', 'Size', 'Kept'],
        s.archives.map(
          (a) => html`<tr>
            <td>${KIND_LABELS[a.kind] ?? a.kind}</td>
            <td><code>${a.newest || html`<span class="mut">none yet</span>`}</code></td>
            <td style="white-space:nowrap">${bytes(a.bytes)}</td>
            <td style="white-space:nowrap">
              ${String(a.generations)}${a.generations === 0 ? null : html` of ${String(s.retain)}`}
            </td>
          </tr>`,
        ),
        560,
      )}
      <div class="cb mut sm">
        <p>
          Counted in <code>${s.backupDir}</code> at the end of that run. A kind with no file is not
          necessarily a fault: the quarantine and the chat core have nothing to save until something is
          there. How many are kept is on <a href="${KEPT_PAGE}">Retention, Backups</a>.
        </p>
      </div>`,
  });
}

/**
 * The live view of a run in flight (CCB-S4-018, D-123).
 *
 * WHAT MAKES THIS HONEST. The bar advances on BYTES within the current step, not on the
 * five step boundaries, because boundaries alone left it frozen for minutes inside the
 * media archive looking broken while the run was fine. But a byte count only becomes a
 * percentage when a real denominator exists: media and quarantine have one (the source
 * directory), and `pg_dump` does not, so that step shows NO bar of its own, only the
 * climbing count and the words that the total is not known in advance. A fabricated
 * percentage would be worse than no percentage, and a bar that sweeps to and fro says
 * nothing the count does not.
 *
 * The encryption pass gets its own substate for the same reason: encrypting a
 * multi-gigabyte archive is real work, and without it the bar sat still through all of it.
 */
function runningSection(p: BackupProgress): SafeHtml {
  const total = p.stages.length || 5;
  const done = p.done.length;
  const known = p.currentTotal > 0;
  const frac = known ? Math.min(1, p.currentBytes / p.currentTotal) : 0;
  // Whole finished steps plus the measured fraction of the current one. When the current
  // step is indeterminate the bar simply holds at the completed-step mark rather than
  // drifting on a guess; the byte count beside it is what shows the work.
  const overall = Math.min(100, Math.round(((done + frac) / total) * 100));
  const stageName = STAGE_LABELS[p.current] ?? p.current;
  const encrypting = p.substate === 'encrypting';
  return section({
    title: 'Backup running',
    id: 'running',
    purpose: 'Read from the record backup.sh updates about once a second. This part refreshes by itself while the run lasts.',
    scope: 'all',
    body: html`<div class="cb" data-backup-running>
        <p class="sy-run-h">
          <strong>${String(done)} of ${String(total)} steps done</strong>${p.current
            ? html`<span class="mut">, now: ${stageName}${encrypting ? html` (encrypting)` : null}</span>`
            : null}
        </p>
        <div class="sy-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${String(overall)}" aria-label="The whole run">
          <span style="width: ${String(overall)}%"></span>
        </div>
        <p class="mut sm">${String(overall)}% of the whole run</p>
        <p class="sy-steps">
          ${p.stages.map((st) => {
            const isDone = p.done.includes(st);
            const isCurrent = p.current === st;
            return tag(
              `${STAGE_LABELS[st] ?? st}${isDone ? ': done' : isCurrent ? ': now' : ''}`,
              isDone ? 'on' : isCurrent ? 'plain' : 'off',
            );
          })}
        </p>
      </div>
      ${p.currentFile
        ? html`<div class="cb">
            <code class="sy-file">${p.currentFile}</code>
            <p ${known ? '' : raw('data-total-unknown')}>
              ${bytes(p.currentBytes)}${known
                ? html` of ${bytes(p.currentTotal)} (${String(Math.round(frac * 100))}%)`
                : html` written<span class="mut">, total not known in advance</span>`}
            </p>
            ${known
              ? html`<div class="sy-bar sy-bar-s"><span style="width: ${String(Math.round(frac * 100))}%"></span></div>`
              : null}
          </div>`
        : null}`,
  });
}

/**
 * The request for a run.
 *
 * It does not run the backup. The panel has no privilege to and cannot acquire any: it
 * writes a request that the root-side path unit picks up. While a run is in flight the
 * button is disabled, so it does not invite a second one beside it.
 */
function runNowSection(csrf: string, pendingMs: number | null, running: boolean): SafeHtml {
  const stale = pendingMs !== null && pendingMs > REQUEST_STALE_MS;
  const waiting = pendingMs !== null && !stale && !running;
  return section({
    title: 'Run one now',
    id: 'run-now',
    purpose:
      'Asks the host for a backup outside the nightly one. The panel cannot run it itself and has no rights to: it leaves a request that the host picks up.',
    scope: 'all',
    rows: [
      row({
        label: running ? 'A backup is running' : 'Request a backup now',
        id: 'request-backup',
        hint: waiting
          ? `Requested ${String(Math.round((pendingMs ?? 0) / 1000))} seconds ago. Waiting for the host to pick it up.`
          : 'How it went shows in the first line of this page when the run has finished, which is the only place that can honestly say.',
        ...(running ? { blocked: 'A second run cannot be started beside the one that is running.' } : {}),
        ...(stale
          ? {
              warn: html`The request was not picked up: it has been waiting
                ${String(Math.round((pendingMs ?? 0) / 1000))} seconds and nothing has taken it. That points at
                <code>cinderella-backup-request.path</code> not being installed or not being switched on on
                the host. See <code>deploy/BACKUP.md</code>.`,
            }
          : {}),
        free: true,
        control: html`${waiting ? tag('requested') : stale ? tag('not picked up', 'warn') : null}
        ${actionForm({
          action: '/backup/run',
          csrf,
          label: running ? 'Backup running' : 'Request a backup',
          tone: 'primary',
          disabled: running,
        })}`,
      }),
    ],
  });
}

/**
 * The self-refreshing region, and the reason it stops on its own.
 *
 * A request takes as long as a backup takes, so the operator should not have to reload
 * to find out how it went. htmx polls this fragment back, and the STOPPING CONDITION is
 * the fragment itself: the polling attributes are only emitted while a request is
 * genuinely outstanding. When the root side consumes the marker the next render omits
 * them and the polling ends, and it ends the same way once a request goes stale. There
 * is no timer that runs forever and nothing that keeps asking after the answer arrived.
 *
 * It reports nothing it has not read. The completed run appears because the status file
 * changed, never because a request was made: when the run ends the "Backup running"
 * section is gone from the next render and the first line says how it went, so a run
 * never ends in silence (CCB-S4-018 Stage 3).
 */
function statusRegion(
  res: BackupStatusResult,
  pending: number | null,
  progress: BackupProgress | null,
  csrf: string,
  now: number,
): SafeHtml {
  const running = progress !== null;
  // The answer first, then the live run, then the action, then the record.
  const inner = html`${verdict(res, running, now)} ${running && progress ? runningSection(progress) : null}
  ${runNowSection(csrf, pending, running)} ${lastRunSection(res)} ${archivesSection(res)}`;
  // THE RACE THIS FIXES (CCB-S4-017, D-122). This used to be the request marker alone.
  // But `cinderella-backup-request.service` deletes that marker in `ExecStartPre`, BEFORE
  // it starts the backup, so it was gone within milliseconds; the first poll eight seconds
  // later concluded nothing was outstanding and stopped watching while the backup still
  // had half a minute to run. The finished run then never appeared without a reload.
  //
  // Two signals now, and the union is what makes it correct end to end. The marker covers
  // the gap between the button press and the run starting; the progress file covers the
  // run itself and outlives the marker by the whole duration of the backup.
  const outstanding = running || (pending !== null && pending <= REQUEST_STALE_MS);
  // Two literal shapes rather than an interpolated attribute, so the polling attributes
  // are either present in the markup or absent from it, with nothing in between.
  // `bleed`: the region spans the page like the sections it holds.
  return outstanding
    ? html`<div
        id="backup-status"
        class="bleed"
        hx-get="/backup/fragment"
        hx-trigger="every 3s"
        hx-swap="outerHTML"
      >
        ${inner}
      </div>`
    : html`<div id="backup-status" class="bleed">${inner}</div>`;
}

/**
 * How often a backup runs and how many are kept: the Backups tab of Publishing, Retention.
 *
 * DISPLAY ONLY, for the reason at the top of this file. The times are what the shipped
 * unit declares, and the page says that this is not the same as what the host is confirmed
 * to run. The one figure that IS observed is how many the last run kept, which the run
 * record carries, and it is shown as observed.
 */
function keptSection(res: BackupStatusResult): SafeHtml {
  const s = res.status;
  return section({
    title: 'Backups: how often, and how many are kept',
    id: 'backups',
    purpose:
      'Set in the systemd unit on the host, not here. The panel cannot read the timer, so the times below are what the shipped unit declares and not what this host is confirmed to run.',
    scope: 'all',
    rows: [
      row({
        label: 'How often a backup runs',
        id: 'backup-schedule',
        hint: html`Every night at <strong>03:30</strong> by the clock of the host, started up to 15 minutes later
          at random. A run that was missed because the host was off is made up at the next start.`,
        wideText: true,
      }),
      row({
        label: 'How many backups are kept',
        id: 'backup-kept',
        hint: s
          ? html`The last run kept the newest <strong>${String(s.retain)}</strong> of each kind of data and removed
              the older ones. This figure is read from the record of that run.`
          : html`The newest <strong>14</strong> of each kind of data, as the shipped script declares. No run
              has recorded what it really kept yet.`,
        wideText: true,
      }),
      row({
        label: 'Check what the host really runs',
        id: 'backup-check',
        hint: html`On the host: <code>systemctl list-timers cinderella-backup.timer</code>`,
        wideText: true,
      }),
      row({
        label: 'Why neither can be changed here',
        id: 'backup-why',
        hint: 'Changing them from the panel would mean a web request rewriting a unit that belongs to root. The panel runs without that right on purpose, so there is no editor here instead of a switched-off one. To change either, edit the unit and the script on the host.',
        wideText: true,
      }),
      row({
        label: 'Whether the last backup worked',
        id: 'backup-state',
        hint: 'What the last run recorded, and asking for one now, is on System, Backups.',
        control: linkButton(PAGE, 'Open Backups'),
      }),
    ],
  });
}

export function registerBackup(app: FastifyInstance, ctx: ViewContext): void {
  async function regionFor(csrf: string): Promise<SafeHtml> {
    const now = Date.now();
    const res = await readBackupStatus(ctx.cfg.backupStatusPath);
    const pending = await pendingRequestAgeMs(ctx.cfg.backupRequestPath, now);
    const progress = await readBackupProgress(
      ctx.cfg.backupProgressPath,
      now,
      PROGRESS_STALE_MS,
    );
    return statusRegion(res, pending, progress, csrf, now);
  }

  app.get<{ Querystring: { error?: string } }>(PAGE, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const where = section({
      title: 'How often, and how many are kept',
      id: 'schedule',
      purpose: 'Not set on this page.',
      scope: 'all',
      rows: [
        row({
          label: 'How often a backup runs and how many are kept',
          id: 'schedule-where',
          hint: 'Stated with everything else that is kept for a time, under Publishing, Retention, on the tab Backups.',
          control: linkButton(KEPT_PAGE, 'Open Retention, Backups'),
        }),
      ],
    });
    return reply.type('text/html').send(
      page({
        title: 'Backups',
        active: 'system:backups',
        csrfToken: csrf,
        body: html`${pageHead('system:backups', {
          purpose:
            'What the last run recorded, and running one now. Read from the record the run writes, not from the backup folder, which the panel cannot see.',
        })}
        ${flash(req.query)} ${await regionFor(csrf)} ${where}`,
      }),
    );
  });

  // The polled fragment. Same source, same renderer, so the live view and the full page
  // can never disagree about what the run record says.
  app.get('/backup/fragment', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    return reply.type('text/html').send((await regionFor(csrf)).value);
  });

  // The Backups tab of Publishing, Retention. The other tabs belong to their own files.
  app.get(KEPT_PAGE, async (req, reply) => {
    const res = await readBackupStatus(ctx.cfg.backupStatusPath);
    return reply.type('text/html').send(
      page({
        title: 'Retention',
        active: 'publishing:retention',
        csrfToken: req.session?.csrfToken ?? '',
        body: html`${pageHead('publishing:retention', { tab: 'backups' })} ${keptSection(res)}`,
      }),
    );
  });

  app.post('/backup/run', async (req, reply) => {
    const actor = req.session?.username ?? 'unknown';
    let failed = false;
    try {
      await requestBackupRun(ctx.cfg.backupRequestPath, actor);
      await writeAudit(ctx.db, actor, 'backup.run.request', 'backup', {
        path: ctx.cfg.backupRequestPath,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error(`Backup: could not write the run request: ${message}`);
      await writeAudit(ctx.db, actor, 'backup.run.request.failed', 'backup', { message });
      failed = true;
    }
    // A request that could not be written is said on the page, not only in the log.
    return reply.redirect(
      failed
        ? `${PAGE}?error=${encodeURIComponent('The request could not be written, so no backup was asked for. The reason is in the log of the service.')}`
        : PAGE,
    );
  });
}
