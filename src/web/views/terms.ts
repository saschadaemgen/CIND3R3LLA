/**
 * Publishing, New terms (CCB-S6-071, D-347).
 *
 * The operator says from when on new terms hold. He sees the text, whom it pauses and what each group
 * is told, and answers one question. NOTHING HERE MOVES A MEMBER: there is no button for that and no
 * route, and the counts are counts. A member agrees with their own message in the group.
 */

import type { FastifyInstance } from 'fastify';
import { announcementFault, ANNOUNCEMENT_MAX, announcementText, newTermsText, REPUBLISH, tellsOfClaude, termsText } from '../../consent/terms.js';
import { termsAnnouncer } from '../../consent/terms-announce.js';
import { planToTell, type TellPlan } from '../../consent/terms-plan.js';
import { captureRoomState } from '../../capture/room-service.js';
import { writeAudit } from '../../db/audit.js';
import {
  currentTerms,
  groupsOfPublished,
  listAnnouncements,
  listTerms,
  publishTerms,
  termsCounts,
  type AnnouncementState,
} from '../../db/terms.js';
import { thinksOutside } from '../../interaction/ai-runtime.js';
import { legalAddress } from '../../interaction/legal-pages.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { asks, wasAsked } from '../panel/ask.js';
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { atWork, field, flash, fmtDate, linkButton, notice, pageHead, row, section, statusTile, statusTiles, table, tag } from './ui.js';

const PAGE = '/publishing/terms';
/** Long enough for the usual two or three groups, so that the page already says how it went. */
const WAIT_MS = 6_000;

const many = (n: number, one: string, more: string): string => `${String(n)} ${n === 1 ? one : more}`;

const STATES: Record<AnnouncementState, [string, 'on' | 'off' | 'warn' | 'plain']> = {
  sent: ['Said', 'on'],
  waiting: ['Not said yet', 'warn'],
  sending: ['Not said yet', 'warn'],
  unclear: ['Not certain', 'warn'],
  dropped: ['Not said, newer terms came', 'off'],
};

export function registerTerms(app: FastifyInstance, ctx: ViewContext): void {
  const planned = async (): Promise<TellPlan> => {
    const { rooms, decisions } = captureRoomState();
    return planToTell(await groupsOfPublished(ctx.db), rooms, decisions);
  };
  /** Why nothing can be published at the moment, or null. */
  const missing = (privacy: string): SafeHtml | null =>
    privacy === ''
      ? html`Your privacy page has no address here, and the terms lead to it.
          <a href="/publishing/consent#legal-pages">Legal pages</a>`
      : captureRoomState().rooms.length === 0
        ? html`She is not running, so no group could be told.`
        : null;

  app.get<{ Querystring: { saved?: string; error?: string; ok?: string } }>(PAGE, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const [versions, counts, plan, told, profiles] = await Promise.all([
      listTerms(ctx.db),
      termsCounts(ctx.db),
      planned(),
      listAnnouncements(ctx.db),
      listBotOnboardingProfiles(ctx.db),
    ]);
    const now = versions[0] ?? (await currentTerms(ctx.db));
    const pages = ctx.interaction.get().legalPages;
    const claude = thinksOutside();
    const blocked = missing(legalAddress(pages, 'privacy', 'en'));
    const botName = (id: number): string => profiles.find((p) => p.id === id)?.displayName ?? `bot ${String(id)}`;
    const languageOf = (id: number): string => (ctx.interaction.get(id).defaultLanguage === 'de' ? 'German' : 'English');
    const next = now.version + 1;
    const pausing = counts.current + counts.paused;

    const tiles = statusTiles([
      statusTile('Version in force', String(now.version), now.version === 1 ? 'The first one' : `Since ${fmtDate(now.publishedAt)}`),
      statusTile('On these terms', String(counts.current), 'Published members who agreed to them'),
      statusTile('Paused', String(counts.paused), counts.paused > 0 ? `Nothing new of theirs goes public until they write ${REPUBLISH}` : 'Nobody waits for new terms'),
      statusTile(
        'Groups she told',
        String(told.filter((a) => a.version === now.version && a.state === 'sent').length),
        now.version === 1 ? 'Nothing new to tell' : `Of ${String(told.filter((a) => a.version === now.version).length)} for this version`,
      ),
    ]);

    const inForce = section({
      title: 'What holds now',
      id: 'in-force',
      scope: 'all',
      purpose: 'What the question says before a member agrees to be published, together with the address of your privacy page. Everybody who asks gets this one.',
      rows: [
        row({ label: 'In English', id: 'in-force-en', wideText: true, hint: termsText(now, 'en') }),
        row({ label: 'In German', id: 'in-force-de', wideText: true, hint: termsText(now, 'de') }),
      ],
    });

    const area = (lang: 'en' | 'de', label: string): SafeHtml => {
      const text = announcementText(pages, lang, claude);
      return row({
        label,
        id: `announcement-${lang}`,
        hint: `For a group whose bot speaks ${lang === 'de' ? 'German' : 'English'}.`,
        control: field.area(lang === 'de' ? 'announcementDe' : 'announcementEn', text, {
          rows: claude ? 14 : 8,
          maxlength: ANNOUNCEMENT_MAX,
          label: `The announcement in ${lang === 'de' ? 'German' : 'English'}`,
        }),
      });
    };

    const question = {
      ask:
        `Publish version ${String(next)} of the terms? ` +
        `${pausing === 0 ? 'Nobody is published at the moment, so nobody is paused.' : `${many(pausing, 'member is', 'members are')} paused until they write ${REPUBLISH} themselves.`} ` +
        `She tells ${many(plan.tell.length, 'group', 'groups')} at once. This cannot be taken back.`,
      yes: 'Yes, publish them',
      done: 'Published',
    };

    const fresh = section({
      title: 'New terms',
      id: 'new-terms',
      scope: 'all',
      form: { action: '/terms/publish', csrf, hidden: { after: now.version }, own_button: true },
      purpose: html`From the moment you publish them, the new version holds for everybody who asks. Whoever agreed to an older one is paused:
        what is public stays, and nothing new of theirs goes public until they write ${REPUBLISH} in the group. You cannot do that for them, not even in your own profiles.`,
      rows: [
        row({ label: `The text of version ${String(next)}, in English`, id: 'new-en', wideText: true, hint: newTermsText('en', claude) }),
        row({ label: `The text of version ${String(next)}, in German`, id: 'new-de', wideText: true, hint: newTermsText('de', claude) }),
        row({
          label: 'Claude',
          id: 'new-claude',
          hint: claude
            ? 'Claude words her answers, so the terms and the announcement say so. Where a group has not been told about Claude yet, the announcement is that notice too, and she says it once.'
            : 'Claude does not word her answers, so neither text speaks of it. Is that what the new terms are about? Then switch it on first and come back.',
          control: linkButton('/engine/routing#who-thinks', 'Who thinks for her'),
        }),
        row({
          label: 'Who is paused by it',
          id: 'new-paused',
          wideText: true,
          hint:
            pausing === 0
              ? 'Nobody. No member is published at the moment.'
              : `${many(pausing, 'published member', 'published members')}${counts.paused > 0 ? `, ${String(counts.paused)} of them paused already` : ''}.`,
        }),
        row({
          label: 'Where she says it',
          id: 'new-groups',
          wideText: true,
          hint:
            plan.tell.length === 0
              ? 'In no group. She is in none in which a published member has written.'
              : plan.tell.map((g) => `${g.name}: ${botName(g.botProfileId)}, in ${languageOf(g.botProfileId)}, ${many(g.members, 'published member', 'published members')}.`).join(' '),
          ...(plan.left.length > 0
            ? {
                warn: `${many(plan.left.length, 'group', 'groups')} with published members she is no longer in (${plan.left.map((g) => `number ${String(g.groupId)}`).join(', ')}). They are paused too and cannot be told there.`,
              }
            : {}),
        }),
        area('en', 'The announcement in English'),
        area('de', 'The announcement in German'),
        row({
          label: `Version ${String(next)}`,
          id: 'publish-new-terms',
          hint: 'She posts the announcement as it stands above.',
          control: html`<button type="submit" class="bt b1" ${asks(question)} ${blocked ? html`disabled` : ''}>Publish new terms</button>`,
          ...(blocked ? { blocked } : {}),
        }),
      ],
    });

    const said =
      told.length === 0
        ? ''
        : section({
            title: 'What she told the groups',
            id: 'told',
            scope: 'all',
            purpose: 'Once for each version and group. What could not be said is tried again every few seconds.',
            body: table(
              ['Version', 'Group', 'Bot', 'State', 'When'],
              told.map(
                (a) => html`<tr>
                  <td>${String(a.version)}</td>
                  <td>${a.groupName}</td>
                  <td>${botName(a.botProfileId)}</td>
                  <td>
                    ${tag(...STATES[a.state])}
                    ${a.state === 'unclear' ? html`<span class="sm mut" style="display:block">She was stopped while saying it, and the chat no longer shows whether it went out. Look into the group.</span>` : ''}
                  </td>
                  <td style="white-space:nowrap">${a.sentAt ? fmtDate(a.sentAt) : ''}</td>
                </tr>`,
              ),
              620,
            ),
          });

    const earlier =
      versions.length < 2
        ? ''
        : section({
            title: 'Every version',
            id: 'versions',
            scope: 'all',
            purpose: 'The text a member agreed to is kept as it was asked. Every agreement keeps its version.',
            body: table(
              ['Version', 'Since', 'Published by', 'Text'],
              versions.map(
                (v) => html`<tr>
                  <td>${String(v.version)}</td>
                  <td style="white-space:nowrap">${v.version === 1 ? 'The first one' : fmtDate(v.publishedAt)}</td>
                  <td>${v.version === 1 ? '' : v.publishedBy}</td>
                  <td>${termsText(v, 'en')}</td>
                </tr>`,
              ),
              760,
            ),
          });

    const waiting = told.filter((a) => a.version === now.version && (a.state === 'waiting' || a.state === 'sending'));
    const open = waiting.length > 0
      ? notice('warn', `She has not told ${waiting.map((a) => a.groupName).join(', ')} yet`, html`${atWork('telling them')} It is tried again every few seconds.`)
      : '';

    reply.type('text/html');
    return page({
      title: 'New terms',
      active: 'publishing:terms',
      csrfToken: csrf,
      body: html`${pageHead('publishing:terms')}${flash(req.query)}${open}${tiles}${inForce}${fresh}${said}${earlier}`,
    });
  });

  app.post('/terms/publish', async (req, reply) => {
    const back = (how: 'ok' | 'error', words: string): unknown => reply.redirect(`${PAGE}?${how}=${encodeURIComponent(words)}`);
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!wasAsked(body)) return back('error', 'Nothing was published: the question was not answered.');
    const textOf = (name: string): string => (typeof body[name] === 'string' ? body[name].replace(/\r\n/g, '\n').trim() : '');
    const after = typeof body['after'] === 'string' && /^\d{1,9}$/.test(body['after']) ? Number(body['after']) : null;
    const pages = ctx.interaction.get().legalPages;
    const privacy = legalAddress(pages, 'privacy', 'en');
    if (after === null || missing(privacy) !== null) {
      return back('error', privacy === '' ? 'Nothing was published: your privacy page has no address here.' : 'Nothing was published: she is not running, so no group could be told.');
    }
    const claude = thinksOutside();
    const texts = { en: textOf('announcementEn'), de: textOf('announcementDe') };
    const fault = announcementFault(texts.en, pages, 'en', claude) ?? announcementFault(texts.de, pages, 'de', claude);
    if (fault !== null) return back('error', `Nothing was published. ${fault}`);

    const plan = await planned();
    const by = req.session?.username ?? 'unknown';
    const version = await ctx.transaction((tx) =>
      publishTerms(tx, {
        after,
        by,
        textEn: newTermsText('en', claude),
        textDe: newTermsText('de', claude),
        namesClaude: claude,
        privacyPage: privacy,
        privacyPageDe: legalAddress(pages, 'privacy', 'de'),
        announcements: plan.tell.map((g) => {
          const lang = ctx.interaction.get(g.botProfileId).defaultLanguage === 'de' ? 'de' : 'en';
          return { botProfileId: g.botProfileId, groupId: g.groupId, groupName: g.name, lang, text: texts[lang] };
        }),
      }),
    );
    if (version === null) return back('error', 'Nothing was published: a newer version is in force already.');
    await writeAudit(ctx.db, by, 'terms.published', `version:${String(version)}`, {
      groups: plan.tell.length,
      namesClaude: claude,
      tellsOfClaude: tellsOfClaude(texts.en, pages, 'en'),
    });
    // She says it now where she can, and otherwise with the next round.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      termsAnnouncer()?.run().catch(() => undefined),
      new Promise((done) => (timer = setTimeout(done, WAIT_MS))),
    ]);
    clearTimeout(timer);
    return back('ok', `Version ${String(version)} of the terms is in force.`);
  });
}
