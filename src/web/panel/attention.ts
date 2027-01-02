/**
 * What needs the operator (CCB-S6-035): the lines Home shows, each from real data and each
 * leading to the page where it is settled.
 *
 * One function, so Home is the only reader and a second surface cannot say something else
 * about the same state. Every source is one that some page of the panel already shows; this
 * invents no state of its own.
 */

import { dashboardStats, type DashboardStats } from '../../db/admin-queries.js';
import type { Queryable } from '../../db/pool.js';
import { countPendingRequests } from '../../db/publication.js';
import { countOpenReports } from '../../db/reports.js';
import { readBackupStatus, type BackupStatusResult } from '../../backup/status.js';
import { captureRoomState } from '../../capture/room-service.js';
import { conflictsOf } from '../../capture/rooms.js';
import { STATE_WORDS } from '../../capture/channel-state.js';
import { channelsInTrouble } from '../../plugins/channel-bridge/membership.js';
import { aiRuntimeSnapshot } from '../../interaction/ai-runtime.js';
import { failureWords, MODEL_FAILURE_WORDS, modelHealth, SMALL_MODEL } from '../../interaction/model-health.js';
import { cardWords, outsideTheCard } from '../../interaction/card-room.js';
import { fmtClock } from './clock.js';
import { legalAddress, type LegalPages } from '../../interaction/legal-pages.js';
import { unknownScopeCount } from '../../capture/scope-diagnostics.js';
import { recentMediaFailures } from '../../media/failures.js';
import { limitsSettings, listContacts, seriousNotices } from '../../db/limits.js';
import { waitingProposals, type Proposal } from '../../db/name-proposals.js';
import { listPublicNames } from '../../db/public-names.js';
import { isDue } from '../../interaction/limits/contacts.js';
import { status } from '../status.js';

export interface AttentionLine {
  /** Stable, for the checks and for the row's address. */
  id: string;
  title: string;
  text: string;
  /** The page where it is settled. */
  href: string;
  /** The words on the way there. */
  action: string;
  /** Decided here, without opening that page (CCB-S6-079). */
  proposal?: Proposal;
}

export interface Attention {
  lines: AttentionLine[];
  stats: DashboardStats;
  backup: BackupStatusResult;
}

/** The nightly backup runs once a day. A day and a half without a run is a missed run. */
const BACKUP_STALE_MS = 36 * 60 * 60 * 1000;

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

/** Whether the last backup counts as not having run, and why. Pure, so it can be driven. */
export function backupProblem(backup: BackupStatusResult, now: number): string | null {
  if (backup.problem === 'never-run') return 'No backup has run yet on this deployment.';
  if (backup.problem === 'unreadable') return `The record of the last run could not be read (${backup.path}).`;
  if (backup.problem === 'malformed') return `The record of the last run is damaged (${backup.path}).`;
  const run = backup.status;
  if (!run) return 'No backup has run yet on this deployment.';
  if (run.result === 'failed') {
    return `The last run failed at the step "${run.stage}" (exit code ${String(run.exitCode)}).`;
  }
  const finished = Date.parse(run.finishedAt);
  if (Number.isFinite(finished) && now - finished > BACKUP_STALE_MS) {
    const hours = Math.floor((now - finished) / 3600000);
    return `The last run finished ${String(hours)} hours ago. It runs every night, so at least one run is missing.`;
  }
  return null;
}

/**
 * The pages with something waiting, for the dots in the sidebar, which every page draws. One small
 * question to the database (the bridge's list of channels); everything else is known here.
 */
export async function waitingPages(db: Queryable, backupStatusPath: string | undefined, now = Date.now()): Promise<string[]> {
  const pages: string[] = [];
  const [channels, backup] = await Promise.all([
    channelsInTrouble(db),
    backupStatusPath ? readBackupStatus(backupStatusPath) : null,
  ]);
  if (modelLines(now).length > 0) pages.push('engine:telemetry');
  if (channels.length > 0) pages.push('abilities:channel-bridge');
  if (conflictsOf(captureRoomState().decisions).length > 0) pages.push('publishing:archive');
  if (recentMediaFailures(1).length > 0) pages.push('publishing:media-safety');
  if (backup !== null && backupProblem(backup, now) !== null) pages.push('system:backups');
  return pages;
}

/** How many help contacts are older than they should be (CCB-S6-068). */
async function contactsDue(db: Queryable, now: number): Promise<number> {
  const [contacts, { months }] = await Promise.all([listContacts(db), limitsSettings(db)]);
  const today = new Date(now).toISOString().slice(0, 10);
  return contacts.filter((c) => isDue(c.checkedOn, months, today)).length;
}

/** What does not answer her: the models she sorts and writes with, and the small one, apart from them. */
function modelLines(now: number): AttentionLine[] {
  const lines: AttentionLine[] = [];
  const way = { href: '/engine/telemetry#answering', action: 'Open Telemetry' };
  const since = (at: number): string => fmtClock(new Date(at), new Date(now));
  const ai = aiRuntimeSnapshot();
  const away = modelHealth.away(ai.inUse);
  if (away) {
    lines.push({
      id: 'model',
      title: `Her model has not answered since ${since(away.since)}`,
      text: `${failureWords(away.part, away.reason)} She cannot talk, and tells whoever asks her something to try again later.`,
      ...way,
    });
  }
  // Slow and not gone, so it is said only while she answers.
  const spilled = ai.enabled && !away ? outsideTheCard([ai.routing.replyModel, ai.routing.intentModel])[0] : undefined;
  if (spilled) lines.push({ id: 'card', ...cardWords(spilled), href: '/engine/routing', action: 'Choose a model' });
  const c = ai.claude;
  if (c?.on && c.usedUp) {
    lines.push({
      id: 'claude-budget',
      title: c.usedUp === 'day' ? "Today's budget for Claude is used up" : "This month's budget for Claude is used up",
      text: `The fixed rules answer until ${c.usedUp === 'day' ? 'midnight' : 'the next month'}. Whoever wants to talk is told to try again later.`,
      href: '/engine/routing#claude-budget',
      action: 'Look at the budget',
    });
  } else if (c?.on && c.nearly) {
    lines.push({
      id: 'claude-budget',
      title: `Most of ${c.nearly === 'day' ? "today's" : "this month's"} budget for Claude is used`,
      text: `More than 80 per cent.${c.nearly === 'month' && c.writes !== c.replyModel ? ' The cheaper model writes her answers for the rest of the month.' : ''} At 100 per cent the fixed rules answer.`,
      href: '/engine/routing#claude-budget',
      action: 'Look at the budget',
    });
  }
  const small = ai.inUse.enabled ? modelHealth.outage(SMALL_MODEL) : null;
  if (small) {
    lines.push({
      id: 'small-model',
      title: `The small model that checks search results has not answered since ${since(small.since)}`,
      text: `${MODEL_FAILURE_WORDS[small.reason]} What she finds on the web cannot be checked, so she does not use it. Your documents are searched by words alone, which finds less.`,
      ...way,
    });
  }
  return lines;
}

/** The beginning of a failure, cut between words and marked as cut. The whole text is below. */
function firstWords(message: string): string {
  if (message.length <= 160) return message;
  return `${message.slice(0, 160).replace(/\s+\S*$/, '')} ...`;
}

export async function readAttention(
  db: Queryable,
  opts: { fileAlertHours: number; backupStatusPath: string; legalPages: LegalPages; now?: number },
): Promise<Attention> {
  const now = opts.now ?? Date.now();
  const [stats, waiting, reports, quarantine, backup] = await Promise.all([
    dashboardStats(db, opts.fileAlertHours),
    countPendingRequests(db),
    countOpenReports(db),
    db.query<{ n: string }>(
      `SELECT count(*) AS n FROM evidence_holds
       WHERE state IN ('active', 'escalated') AND (source = 'csam' OR state = 'escalated')`,
    ),
    readBackupStatus(opts.backupStatusPath),
  ]);
  const streams =
    legalAddress(opts.legalPages, 'notice', 'de') === ''
      ? Number((await db.query<{ n: string }>('SELECT count(*) AS n FROM embed_instances')).rows[0]?.n ?? 0)
      : 0;
  const quarantined = Number(quarantine.rows[0]?.n ?? 0);

  const lines: AttentionLine[] = modelLines(now);

  if (status.botState === 'failed') {
    lines.push({
      id: 'bot-failed',
      title: 'She is not running',
      text: status.botError ?? 'The chat core did not start. Nothing is recorded and nobody is answered.',
      href: '/home#state',
      action: 'See her state',
    });
  }
  if (waiting > 0) {
    lines.push({
      id: 'approvals',
      title: `${plural(waiting, 'publication request is', 'publication requests are')} waiting for your approval`,
      text: 'Nothing a member asks to publish is public until you approve it.',
      href: '/publishing/approvals',
      action: 'Decide',
    });
  }
  if (reports > 0) {
    lines.push({
      id: 'reports',
      title: `${plural(reports, 'report awaits', 'reports await')} review`,
      text: 'Content a visitor of the public stream flagged.',
      href: '/publishing/reports',
      action: 'Review',
    });
  }
  if (quarantined > 0) {
    lines.push({
      id: 'quarantine',
      title: `${plural(quarantined, 'item is', 'items are')} withheld in quarantine`,
      text: 'A screening match or an escalated report. Served to nobody until it is settled.',
      href: '/publishing/media-safety#quarantine',
      action: 'Open',
    });
  }
  if (streams > 0) {
    lines.push({
      id: 'legal-notice',
      title: 'The legal notice of the public pages is missing',
      text: 'Whoever opens a stream or a post by its own address finds nobody who answers for it.',
      href: '/publishing/consent#legal-pages',
      action: 'Enter the address',
    });
  }
  const fileTrouble = stats.mediaFailed + stats.mediaAtRisk;
  if (fileTrouble > 0) {
    lines.push({
      id: 'files',
      title: `${plural(fileTrouble, 'file was', 'files were')} not received`,
      text: `${String(stats.mediaFailed)} failed, ${String(stats.mediaAtRisk)} missing for more than ${String(opts.fileAlertHours)} hours. The relays drop a file after about 48 hours.`,
      href: '/publishing/archive?deleted=no',
      action: 'See the messages',
    });
  }
  const withheld = recentMediaFailures(50);
  if (withheld.length > 0) {
    lines.push({
      id: 'media',
      title: `${plural(withheld.length, 'file is', 'files are')} withheld or cannot be served`,
      text: 'A file that could not be cleaned is not published. Anything else here is a fault.',
      href: '/publishing/media-safety#withheld',
      action: 'Open',
    });
  }
  const serious = await seriousNotices(db);
  if (serious.length > 0) {
    const rooms = [...new Set(serious.map((n) => n.groupName))];
    lines.push({
      id: 'serious',
      title: `A serious topic came up ${serious.length === 1 ? 'once' : `${String(serious.length)} times`}`,
      text: `${serious.slice(0, 3).map((n) => `${n.groupName}, ${fmtClock(new Date(n.at), new Date(now))}`).join('. ')}${serious.length > 3 ? ` and ${String(serious.length - 3)} more` : ''}. What was said is kept nowhere for you; the group${rooms.length === 1 ? '' : 's'} can read it.`,
      href: '/character/limits#around',
      action: 'Seen',
    });
  }
  // A member proposed their own name (CCB-S6-074, D-362).
  const proposed = await waitingProposals(db);
  for (const p of proposed) {
    lines.push({
      id: `name-proposal-${String(p.id)}`,
      title: `${p.name} wants to be on the list of public names, as: ${p.meaning}`,
      text: `In ${p.groupName || 'a group'}, ${fmtClock(new Date(p.proposedAt), new Date(now))}. Nothing is open before you approve it.`,
      href: `/abilities/public-names?proposal=${String(p.id)}`,
      action: 'Open',
      proposal: p,
    });
  }
  // Whoever carries a public name has to know before it is used (CCB-S6-074).
  const untold = (await listPublicNames(db)).filter((e) => e.takenBackAt === null && e.carriers.some((c) => c.toldAt === null && c.failedAt !== null));
  if (untold.length > 0) {
    lines.push({
      id: 'public-names',
      title: `${plural(untold.length, 'public name waits', 'public names wait')}`,
      text: 'A member who carries it could not be told privately. She tries again every few hours, or you tell them.',
      href: untold.length === 1 ? `/abilities/public-names?entry=${String(untold[0]?.id)}` : '/abilities/public-names',
      action: 'Open it',
    });
  }
  const due = await contactsDue(db, now);
  if (due > 0) {
    lines.push({
      id: 'help-contacts',
      title: `Please check ${plural(due, 'help contact', 'help contacts')}`,
      text: 'They were last looked at too long ago. A wrong number is worse than none.',
      href: '/character/limits/contacts',
      action: 'Check them',
    });
  }
  const conflicts = conflictsOf(captureRoomState().decisions);
  if (conflicts.length > 0) {
    lines.push({
      id: 'capture',
      title: `${plural(conflicts.length, 'room has', 'rooms have')} more than one bot and nobody chosen to record it`,
      text: 'One was chosen for now so that nothing is recorded twice. Say which one it should be.',
      href: '/publishing/archive/rooms',
      action: 'Choose',
    });
  }
  const channels = await channelsInTrouble(db);
  if (channels.length > 0) {
    const first = channels[0];
    lines.push({
      id: 'channels',
      title: `${plural(channels.length, 'channel is', 'channels are')} not connected`,
      text: `${channels.map((c) => `${c.name}: ${STATE_WORDS[c.state].replace(/^N/, 'n')}`).join('. ')}. Nothing new arrives from ${channels.length === 1 ? 'it' : 'them'}.`,
      href: `/abilities/channel-bridge?bot=${String(first?.botProfileId ?? '')}#channels`,
      action: 'Connect or remove',
    });
  }
  const unknownScopes = unknownScopeCount();
  if (unknownScopes > 0) {
    lines.push({
      id: 'scopes',
      title: `${plural(unknownScopes, 'message was', 'messages were')} left out for a reason the panel does not know`,
      text: 'Neither a public message nor an expected private one. Not a leak, and worth understanding.',
      href: '/home#left-out',
      action: 'See which',
    });
  }
  const backupSays = backupProblem(backup, now);
  if (backupSays !== null) {
    lines.push({
      id: 'backup',
      title: backup.problem === 'never-run' ? 'No backup has run yet' : 'The last backup did not go well',
      text: backupSays,
      href: '/system/backups',
      action: 'Open backups',
    });
  }
  if (status.recentErrors.length > 0) {
    const newest = status.recentErrors[0];
    lines.push({
      id: 'errors',
      title: `${plural(status.recentErrors.length, 'failure', 'failures')} since she started`,
      text: newest ? firstWords(newest.message) : '',
      href: '/home#failures',
      action: 'Read them',
    });
  }

  return { lines, stats, backup };
}
