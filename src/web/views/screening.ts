/**
 * Publishing, Media safety (CCB-S3-012 §4; its place and look CCB-S6-035).
 *
 * What happens to a file before it can be public: it is cleaned of metadata or not published,
 * it is compared against hashes of known material, and a match is quarantined. Then the
 * other direction: whether the files she sends arrive.
 *
 * THE HARD RULE OF THE QUARANTINE SECTION: it never renders, embeds, previews, thumbnails or
 * links to quarantined content. Not the text, not the media, not a filename. An
 * operator may not analyse suspect material, so the console must not put it in
 * front of them, and "just a thumbnail" is exactly the thing being forbidden.
 * What it shows is a message id, a timestamp, a provider and a state, which is
 * everything needed to hand a reference to a lawyer and nothing more. The one link beside it
 * leads to the page where a hold is DECIDED, never to the item.
 *
 * That is why this is a separate page from Evidence holds, which DOES show a text
 * preview: an ordinary report hold is content an operator is expected to review,
 * and a quarantine is content they must not.
 */

import type { FastifyInstance } from 'fastify';

import { describeMediaEncryption } from '../../media/at-rest.js';
import { recentMediaFailures, type MediaFailureReason } from '../../media/failures.js';
import {
  activeScreeningProvider,
  recentScreeningAttempts,
  screeningHealth,
} from '../../screening/service.js';
import { html, page } from '../html.js';
import type { ViewContext } from '../server.js';
import { fileDeliverySection } from './file-delivery-card.js';
import { factList, fmtDate, linkButton, notice, pageHead, row, section, table, tag, textLink } from './ui.js';

function ago(at: number | null): string {
  if (at === null) return 'never';
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return `${String(s)} s ago`;
  if (s < 3600) return `${String(Math.round(s / 60))} min ago`;
  return `${String(Math.round(s / 3600))} h ago`;
}

/**
 * Why a file is not served, in plain words. A reason added later does not compile until it
 * is named here.
 */
const WITHHELD_WORDS: Record<MediaFailureReason, { text: string; fault: boolean }> = {
  withheld: { text: 'Not published: the file cannot be cleaned', fault: false },
  'no-derivative': { text: 'Fault: the cleaned copy is missing and could not be made', fault: true },
  'derivative-unreadable': { text: 'Fault: the file cannot be read on disk', fault: true },
  'strip-failed': { text: 'Fault: cleaning failed', fault: true },
};

export function registerScreening(app: FastifyInstance, ctx: ViewContext): void {
  app.get('/publishing/media-safety', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const provider = activeScreeningProvider();
    const health = screeningHealth(provider);
    const encryption = describeMediaEncryption();

    const { rows: quarantined } = await ctx.db.query<{
      message_id: string;
      created_at: string;
      state: string;
      source: string;
      sender: string | null;
    }>(
      `SELECT h.message_id, h.created_at, h.state, h.source, m.sender_member_id AS sender
       FROM evidence_holds h
       LEFT JOIN messages m ON m.id = h.message_id
       WHERE h.state IN ('active', 'escalated')
         AND (h.source = 'csam' OR h.state = 'escalated')
       ORDER BY h.created_at DESC`,
    );

    const attempts = recentScreeningAttempts(25);
    const withheld = recentMediaFailures(50);
    const faults = withheld.filter((f) => WITHHELD_WORDS[f.reason].fault).length;

    const metadata = section({
      title: 'Metadata',
      id: 'metadata',
      purpose: 'What a file says about its author without anybody having written it.',
      scope: 'all',
      rows: [
        row({
          label: 'Files are always cleaned before they are published',
          id: 'metadata-removal',
          hint: 'Author, device, place and time are removed from every picture, video, voice message and document. What a visitor gets is the cleaned copy, never the file as it was sent. A file that cannot be cleaned is not published. There is no switch for this.',
          control: tag('always', 'on'),
        }),
      ],
    });

    const withheldSection = section({
      title: 'Withheld, or not served',
      id: 'withheld',
      purpose:
        'Files of published messages that a visitor does not get. "Not published" means the file itself is the reason, and it stays that way. A fault is something to repair: most often the service may not write into the folder for cleaned copies. Kept in memory since she started, so the list is empty after a restart.',
      scope: 'all',
      ...(faults > 0 ? { aside: tag(`${String(faults)} fault${faults === 1 ? '' : 's'}`, 'warn') } : {}),
      body:
        withheld.length === 0
          ? html`<div class="cb mut" data-none>Nothing has been withheld since she started.</div>`
          : table(
              ['When', 'Message', 'Why', 'Detail'],
              withheld.map(
                (f) => html`<tr>
                  <td class="mut pb-nowrap">${fmtDate(new Date(f.at).toISOString())}</td>
                  <td>${textLink(`/publishing/archive?id=${String(f.messageId)}`, `message ${String(f.messageId)}`)}</td>
                  <td>${WITHHELD_WORDS[f.reason].fault ? html`<span class="pb-amber">${WITHHELD_WORDS[f.reason].text}</span>` : WITHHELD_WORDS[f.reason].text}</td>
                  <td class="mut">${f.detail}</td>
                </tr>`,
              ),
              620,
            ),
    });

    const screening = section({
      title: 'Screening for known illegal material',
      id: 'screening',
      purpose:
        'Every picture is compared, when it arrives and whether or not its author agreed to anything, against a list of hashes of known material. No person looks and nothing is analysed. The files of a match are moved out of reach and served to nobody.',
      scope: 'all',
      body: html`<div class="cb pb-prose">
          <p>
            It finds <strong>known</strong> material only. It does <strong>not</strong> find new or unseen
            material, and "no match" means only "not on the list". It is not a guarantee, and nothing in
            this product presents it as one.
          </p>
          <p>
            A match is a signal, not evidence. The right answer is to preserve and report through your legal
            process, never to delete: destroying a match destroys what makes a prosecution possible. So a
            quarantined item is held, not removed, and no path in this system can delete it.
          </p>
          <p>
            ${provider.name === 'none'
              ? 'No screening provider is set up. Nothing is sent anywhere, and every item is recorded as "not screened". This is how the panel ships.'
              : 'A provider is active. Screening runs when a picture arrives, independent of consent.'}
          </p>
        </div>
        <div class="cb">
          ${factList([
            ...(provider.name === 'none'
              ? ([['Provider', 'None set up']] as [string, string][])
              : ([
                  ['Provider', health.label],
                  ['Ready to use', health.configured ? 'Yes' : 'No'],
                ] as [string, string][])),
            [
              'Sends files off this machine',
              health.transmitsContent ? html`<span class="pb-amber">Yes</span>` : 'No, nothing leaves the host',
            ],
            ['Pictures screened', String(health.screened)],
            [
              'Matches',
              health.matches > 0 ? html`<span class="pb-amber">${String(health.matches)}</span>` : '0',
            ],
            [
              'Errors',
              health.errors > 0 ? html`<span class="pb-amber">${String(health.errors)}</span>` : '0',
            ],
            ['Last activity', ago(health.lastAt)],
            ...(health.lastError ? [['Last error', health.lastError] as [string, string]] : []),
          ])}
        </div>`,
    });

    const quarantine = section({
      title: 'Quarantine',
      id: 'quarantine',
      purpose:
        'A screening match, or a report you escalated. Kept off the website, preserved, and not deletable. This page lists a reference and nothing else, and the files of a quarantined item are served to nobody, this panel included.',
      scope: 'all',
      ...(quarantined.length > 0 ? { aside: tag(String(quarantined.length), 'warn') } : {}),
      body:
        quarantined.length === 0
          ? html`<div class="cb mut" data-none>Nothing is quarantined.</div>`
          : html`${notice(
                'warn',
                'Do not open, download or examine a quarantined item',
                'Hand the reference to your lawyer. What can be decided about a hold (release after a verified false match, or escalate) is decided on Evidence holds.',
                linkButton('/publishing/reports/holds', 'Open Evidence holds', 'primary'),
              )}
              ${table(
                ['Reference', 'Why', 'State', 'Since'],
                quarantined.map(
                  (q) => html`<tr>
                    <td class="pb-mono">message:${q.message_id}</td>
                    <td>${q.source === 'csam' ? tag('screening match', 'warn') : tag('escalated', 'warn')}</td>
                    <td>${q.state}</td>
                    <td class="mut">${fmtDate(q.created_at)}</td>
                  </tr>`,
                ),
                520,
              )}`,
    });

    const originals = section({
      title: 'Originals on disk',
      id: 'originals',
      purpose:
        'The file as a member sent it, kept for you and never served to a visitor. Encryption, once set up, covers every original and not only suspect ones, so that it says nothing about suspicion. The cleaned, published copy is not encrypted: it is public anyway.',
      scope: 'all',
      rows: [
        row({
          label: 'Originals are encrypted on disk',
          id: 'originals-encrypted',
          hint: encryption.configured
            ? html`With ${encryption.algo}. The key is the setting <code>MEDIA_SECRET</code> in the
                environment of the service; it is not stored with the files.`
            : html`Not set up: originals are stored as they are. Set <code>MEDIA_SECRET</code> in the
                environment of the service and restart to switch it on.`,
          control: encryption.configured ? tag('on', 'on') : tag('off', 'warn'),
          ...(encryption.configured
            ? {
                warn: html`Back up <code>MEDIA_SECRET</code> separately from the media backups. A restore
                  without it gives unreadable files, and there is no older key to fall back on.`,
              }
            : {}),
        }),
      ],
    });

    const activity = section({
      title: 'Screening activity',
      id: 'activity',
      purpose: 'The 25 newest comparisons since she started. A reference and a result, never the file.',
      scope: 'all',
      body:
        attempts.length === 0
          ? html`<div class="cb mut">Nothing has been screened since she started.</div>`
          : table(
              ['When', 'Reference', 'Provider', 'Result', 'Took'],
              attempts.map(
                (a) => html`<tr>
                  <td class="mut pb-nowrap">${ago(a.at)}</td>
                  <td class="pb-mono">message:${String(a.messageId)}</td>
                  <td>${a.provider}</td>
                  <td>
                    ${a.verdict === 'match' || a.verdict === 'error' ? tag(a.verdict, 'warn') : a.verdict}
                  </td>
                  <td class="mut">${String(a.ms)} ms</td>
                </tr>`,
              ),
              520,
            ),
    });

    reply.type('text/html');
    return page({
      title: 'Media safety',
      active: 'publishing:media-safety',
      csrfToken: csrf,
      body: html`${pageHead('publishing:media-safety', {
        purpose:
          'What happens to a file before it can be public: metadata removal, screening and quarantine. And whether the files she sends arrive.',
      })}${metadata}${withheldSection}${screening}${quarantine}${originals}${activity}${fileDeliverySection()}`,
    });
  });
}
