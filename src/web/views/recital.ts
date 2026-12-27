/**
 * The Recital page (CCB-S4-047, D-149): the Book as a performance. Rebuilt in sections under
 * CCB-S6-035, at Character, The Recital.
 *
 * ── WHAT THIS PAGE IS FOR ────────────────────────────────────────────────────
 *
 * The Book page answers "what are her laws". This one answers "what does a member actually
 * hear when they ask for them", which is a different question with a different failure mode.
 * Every check on the recital can be green while the reading is wrong: chapters in an order
 * that makes no sense, an image nobody assigned, a bound that quietly drops two chapters, or
 * a law sitting in no chapter at all and therefore never read.
 *
 * So the page shows the PLAN, not the configuration: the messages in order, what each one
 * holds, how many laws it leaves unread, and, loudly, which quotable laws no chapter claims.
 * That last one exists because of D-105. A law a later migration adds lands in a family's
 * chapter automatically; a law in a NEW family lands nowhere, the recital keeps working, and
 * nothing would say a law had stopped being read out.
 *
 * ── AND WHY THE IMAGE ARRIVES AS BASE64 ──────────────────────────────────────
 *
 * The console has no multipart parser. Adding one means a new dependency parsing
 * attacker-shaped input on the most hostile surface in the product, to move a handful of
 * operator images the server re-encodes anyway. The browser base64s the file into an ordinary
 * form field instead, and `storeChapterImage` does the part that actually matters: decode,
 * re-encode through sharp, name from the content hash.
 */

import type { FastifyInstance } from 'fastify';
import {
  listRecitalChapters,
  setRecitalChapterImage,
  updateRecitalChapter,
} from '../../db/recital-chapters.js';
import { listPromptRules } from '../../db/prompt-rules.js';
import {
  ASSET_MAX_BYTES,
  AssetError,
  resolveAssetPath,
  storeChapterImage,
} from '../../media/assets.js';
import { FOLLOW_UP_MAX_RULES } from '../../interaction/rule-overview.js';
import { countRuleInvocations, listRecentRuleInvocations } from '../../db/rule-invocations.js';
import {
  DEFAULT_RECITAL_SETTINGS,
  RECITAL_MAX_MESSAGES,
  RECITAL_MAX_PACING_MS,
  RECITAL_MIN_MESSAGES,
  RECITAL_MIN_PACING_MS,
  planRecital,
  recitalClosing,
  unassignedRules,
  type RecitalChapter,
} from '../../interaction/recital.js';
import { DEFAULT_INTERACTION } from '../../interaction/settings.js';
import { log } from '../../log.js';
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import {
  actionForm,
  factList,
  field,
  flash,
  fmtDate,
  pageHead,
  row,
  section,
  table,
  tag,
} from './ui.js';

/** Where the page is read. Its forms still post to `/book/recital/...`. */
const RECITAL = '/character/recital';

function bodyString(body: unknown, key: string): string {
  const value = (body as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' ? value : '';
}

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

/** What the record calls the two decisions it holds, in words. */
const DECISIONS: Record<string, string> = {
  'pre-search': 'A lookup refused before any search',
  disclosure: 'Refused to say which laws are withheld',
  moderation: 'A moderation decision',
};

function chapterSection(
  chapter: RecitalChapter,
  claimed: number,
  read: number,
  csrf: string,
): SafeHtml {
  const formId = `chapter-form-${chapter.id}`;
  const at = `chapter-${chapter.id}`;
  return section({
    title: `Chapter ${String(chapter.ord)}: ${chapter.titleEn}`,
    id: at,
    purpose: html`One chapter of the reading: its title, the laws it claims and the picture sent with it. At the
      present length ${String(read)} of its ${plural(claimed, 'law is', 'laws are')} read.`,
    scope: 'all',
    aside: html`${chapter.enabled ? tag('in the reading', 'on') : tag('skipped', 'off')}
    ${chapter.imagePath ? tag('with a picture') : tag('text only', 'off')}`,
    rows: [
      row({
        label: 'Title, English',
        id: `${at}-title-en`,
        hint: 'What the chapter is called when she reads to an English speaking group.',
        control: field.text('titleEn', chapter.titleEn, { form: formId }),
      }),
      row({
        label: 'Title, German',
        id: `${at}-title-de`,
        hint: 'What the chapter is called when she reads to a German speaking group.',
        control: field.text('titleDe', chapter.titleDe, { form: formId }),
      }),
      row({
        label: 'Read this chapter',
        id: `${at}-enabled`,
        hint: 'Off: the chapter is skipped, and its laws are not read out by any other chapter.',
        control: field.toggle('enabled', chapter.enabled, { form: formId, label: 'Read this chapter' }),
      }),
      row({
        label: 'Picture',
        id: `${at}-picture`,
        hint: html`Sent with the chapter's message. Without one the chapter is sent as text, which is a normal
          state: a missing picture never holds a chapter back. The server re-encodes what you upload.
          <noscript>Uploading a picture needs scripts switched on in this browser.</noscript>`,
        control: html`<div class="chap-pic">
          ${chapter.imagePath
            ? html`<div class="chap-has">
                <img src="/book/recital/chapter/${chapter.id}/image" alt="The picture of this chapter" class="chap-img" />
                ${actionForm({
                  action: `/book/recital/chapter/${chapter.id}/image/clear`,
                  csrf,
                  label: 'Remove the picture',
                  small: true,
                })}
              </div>`
            : null}
          <form method="post" action="/book/recital/chapter/${chapter.id}/image" data-image-upload class="chap-up">
            <input type="hidden" name="_csrf" value="${csrf}" />
            <input type="hidden" name="imageData" value="" />
            <input type="file" accept="image/*" aria-label="A picture for chapter ${String(chapter.ord)}" />
            <button type="submit" class="bt b2 bt-s">${chapter.imagePath ? 'Replace' : 'Upload'}</button>
            <span data-image-upload-status class="mut sm">Choose a picture first.</span>
          </form>
        </div>`,
      }),
    ],
    advanced: [
      row({
        label: 'Laws in this chapter',
        id: `${at}-prefixes`,
        hint: html`The beginnings of law ids, separated by commas. The longest match wins across all chapters, so
          <code>prompt.</code> can be split by giving another chapter <code>prompt.person-name-guard.</code>. A new
          law in a family listed here needs nothing done; one in a new family shows on this page as claimed by no
          chapter.`,
        control: field.text('rulePrefixes', chapter.rulePrefixes.join(', '), { form: formId, mono: true }),
      }),
      row({
        label: 'Line if the model says nothing usable, English',
        id: `${at}-fallback-en`,
        hint: 'What she reads to lead into the chapter when the model fails. Never empty: a model failure costs the flourish, never the law.',
        control: field.text('fallbackEn', chapter.fallbackEn, { form: formId }),
      }),
      row({
        label: 'Line if the model says nothing usable, German',
        id: `${at}-fallback-de`,
        hint: 'The same line for a German speaking group. Never empty.',
        control: field.text('fallbackDe', chapter.fallbackDe, { form: formId }),
      }),
    ],
    // The settings of this chapter belong to this form by its id. They cannot sit INSIDE it:
    // the picture has two forms of its own in the rows above, and a form may not hold a form.
    body: html`<form method="post" action="/book/recital/chapter/${chapter.id}" id="${formId}" data-save>
      <input type="hidden" name="_csrf" value="${csrf}" />
      <div class="sa sa-nojs"><button type="submit" class="bt b1">Save chapter ${String(chapter.ord)}</button></div>
    </form>`,
  });
}

export function registerRecital(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Querystring: { saved?: string; error?: string } }>(RECITAL, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const chapters = await listRecitalChapters(ctx.db);
    const rules = await listPromptRules(ctx.db);
    const s = ctx.interaction.get().recital;
    const plan = planRecital(chapters, rules, { lang: 'en', maxMessages: s.maxMessages });
    const orphans = unassignedRules(chapters, rules);
    const scene = ctx.interaction.get().bookScene;
    const record = ctx.interaction.get().invocationRecord;
    const invocations = record.enabled ? await listRecentRuleInvocations(ctx.db, 100) : [];
    // The COUNT is the table's, not the page's (CCB-S5-063): "N recorded decisions" used
    // to be the length of this 100-row fetch, silently understating past 100.
    const invocationTotal = record.enabled ? await countRuleInvocations(ctx.db) : 0;

    // What each chapter HOLDS against what the plan actually reads, so a bound that quietly
    // drops laws is visible as a number rather than as a surprise in a group.
    const held = new Map<string, number>();
    for (const chapter of chapters) {
      held.set(
        chapter.id,
        planRecital([chapter], rules, { lang: 'en', maxMessages: RECITAL_MAX_MESSAGES }).beats
          .slice(1)
          .reduce((n, b) => n + b.rules.length + b.omitted, 0),
      );
    }
    const readPer = new Map<string, number>();
    for (const beat of plan.beats) {
      if (!beat.chapterId) continue;
      readPer.set(beat.chapterId, (readPer.get(beat.chapterId) ?? 0) + beat.rules.length);
    }
    const lawsRead = plan.beats.slice(1).reduce((n, b) => n + b.rules.length, 0);
    const readsAtAll = s.mode === 'asked' || s.mode === 'always';

    const answers = section({
      title: 'How she answers a question about her rules',
      id: 'answers',
      purpose:
        'What a member gets who asks about her rules or laws: a short overview, a few laws quoted straight away, or the Book read out chapter by chapter.',
      scope: 'all',
      form: { action: '/book/recital/settings', csrf, save: 'Save' },
      rows: [
        row({
          label: 'Answer',
          hint: html`<strong>Overview</strong>: she says how many laws she has, what they broadly cover, that some
            are withheld and why, and asks what the member wants to know. Laws are quoted on the follow-up, at most
            ${String(FOLLOW_UP_MAX_RULES)} at a time. <strong>Quote a few laws straight away</strong> reads in a
            busy group as a block of text nobody finishes. The two readings send the Book as several messages,
            which is pleasant in a quiet group and a lot of messages in a busy one.`,
          // Said only when it is true: with the answer below switched on, a member who names
          // the Book is told what the Book holds before a reading is considered at all, so
          // this choice never reads anything out.
          ...(s.mode === 'asked' && scene.enabled
            ? {
                warn: 'With this choice nothing is read out at present: "Say what the Book holds", in the section "Asked for the Book by name" below, is on and answers first. Switch that off to have the Book read out to a member who names it.',
              }
            : {}),
          control: field.select(
            'mode',
            s.mode,
            [
              ['overview', 'Overview, then answer the follow-up'],
              ['brief', 'Quote a few laws straight away'],
              ['asked', 'Overview, and the Book read out when asked for it by name'],
              ['always', 'The Book read out for any question about her rules'],
            ],
            { def: DEFAULT_RECITAL_SETTINGS.mode },
          ),
        }),
      ],
      advanced: [
        row({
          label: 'Messages in one reading',
          hint: `The opening counts as one. A larger number reads more of each chapter; a smaller one drops chapters from the middle and always keeps the ending. Between ${String(RECITAL_MIN_MESSAGES)} and ${String(RECITAL_MAX_MESSAGES)}, held in code as well as here, because this is the only setting standing between a question and a group full of messages.`,
          control: field.number('maxMessages', s.maxMessages, {
            min: RECITAL_MIN_MESSAGES,
            max: RECITAL_MAX_MESSAGES,
            unit: 'messages',
            def: DEFAULT_RECITAL_SETTINGS.maxMessages,
          }),
        }),
        row({
          label: 'Pause between two messages',
          hint: `Messages with no gap between them read as a dump. They are queued, so a long pause costs nothing and survives a restart. Between ${String(RECITAL_MIN_PACING_MS)} and ${String(RECITAL_MAX_PACING_MS)} thousandths of a second.`,
          control: field.number('pacingMs', s.pacingMs, {
            min: RECITAL_MIN_PACING_MS,
            max: RECITAL_MAX_PACING_MS,
            step: 500,
            unit: 'ms',
            def: DEFAULT_RECITAL_SETTINGS.pacingMs,
          }),
        }),
      ],
      body: html`<div class="cb notes">
        <p>
          <strong>What a reading costs, and how often one can happen.</strong> A reading has its own allowance,
          taken whole before the first word: <strong>one per member and two per chat, per minute</strong>, fixed in
          code. If it is spent she gives the short answer instead. It also takes one ordinary reply allowance,
          because it is still her speaking.
        </p>
        <p>
          It is not counted as ${String(plan.beats.length)} replies. The reply allowance is
          ${String(ctx.interaction.get().replyLimitPerMember)} per member per minute, so counted that way no reading
          could ever start. At the present length the most one group can receive is
          <strong>${String(plan.beats.length * 2)} messages in a minute</strong>, and only if two different members
          ask inside the same minute.
        </p>
      </div>`,
    });

    const reading = section({
      title: 'The reading, as it stands',
      id: 'reading',
      purpose: readsAtAll
        ? 'What a member receives when the Book is read out: the messages in order, and the laws each one holds.'
        : 'What a member would receive if the Book were read out: the messages in order, and the laws each one holds. With the answer chosen above, nothing is read out.',
      scope: 'all',
      body: html`${factList([
          ['Messages', String(plan.beats.length)],
          ['Laws read', String(lawsRead)],
          [
            'Left out by the length',
            html`${String(plan.omitted)}${plan.truncated
              ? html` <span class="rwn">The reading is cut short by "Messages in one reading".</span>`
              : null}`,
          ],
          ['Withheld from members', `${String(plan.withheld)}. These are never read out.`],
        ])}
        <ol class="beats">
          ${plan.beats.map(
            (beat, i) => html`<li class="cb beat">
              <span class="beat-n mut sm">${String(i + 1)}</span>
              <div>
                <span class="beat-t">${beat.title ?? 'Opening'}</span>
                ${beat.imagePath ? tag('with a picture') : null}
                <span class="mut sm">
                  ${beat.rules.length > 0
                    ? html`${plural(beat.rules.length, 'law', 'laws')}${beat.omitted > 0
                        ? html`, ${String(beat.omitted)} not read`
                        : null}`
                    : html`her voice only`}
                </span>
                ${beat.rules.length > 0
                  ? html`<span class="beat-laws">
                      ${beat.rules.map(
                        (rule) =>
                          html`<a href="/character/book/law/${encodeURIComponent(rule.id)}"><code>${rule.id}</code></a> `,
                      )}
                    </span>`
                  : null}
              </div>
            </li>`,
          )}
        </ol>
        <div class="cb">
          <p>
            The closing line is appended by the application and not written by the model, because it is a promise
            and not a flourish: <em>${recitalClosing(plan, false)}</em>
          </p>
        </div>`,
    });

    const byName = section({
      title: 'Asked for the Book by name',
      id: 'by-name',
      purpose:
        'What she answers to "show me the Book of Eli" or "read me your book". A question about her rules or laws is not this: it gets the answer chosen at the top of the page.',
      scope: 'all',
      form: { action: '/book/recital/story', csrf, save: 'Save' },
      rows: [
        row({
          label: 'Say what the Book holds',
          hint: html`On: she says how many laws the Book holds, how many of them she may read out, and how to ask for
            one. No law is quoted. The words are the line "Asked for the Book by name" on
            <a href="/character/voice">Voice and texts</a>. Off: a question naming the Book gets the answer chosen at
            the top of the page.`,
          control: field.toggle('storyEnabled', scene.enabled, {
            def: DEFAULT_INTERACTION.bookScene.enabled,
            label: 'Say what the Book holds',
          }),
        }),
      ],
      body: html`<div class="cb notes">
        <p>
          <strong>Asking for one law</strong> works either way: by its number, on a subject, or any of them. The
          application picks the law and prints it under her words. A law nobody chose is never one of the hard
          limits; those stay readable by number and by subject.
        </p>
      </div>`,
    });

    const recordSection = section({
      title: 'Record of laws applied',
      id: 'record',
      purpose:
        'A list of the moments the application itself applied a law: which law, in which chat, when. It holds nothing a member wrote.',
      scope: 'all',
      form: { action: '/book/recital/record', csrf, save: 'Save' },
      rows: [
        row({
          label: 'Keep the record',
          hint: 'On: each such moment is written down, and she may tell a member how often a law she quotes was applied. Off: nothing new is written and this page lists nothing.',
          control: field.toggle('recordEnabled', record.enabled, {
            def: DEFAULT_INTERACTION.invocationRecord.enabled,
            label: 'Keep the record',
          }),
        }),
      ],
      advanced: [
        row({
          label: 'Keep entries for',
          hint: 'Older entries are removed. 0 keeps them all. Nothing a member wrote is stored, so this is a question of size and not of privacy.',
          control: field.number('recordRetention', record.retentionDays, {
            min: 0,
            max: 3650,
            unit: 'days',
            def: DEFAULT_INTERACTION.invocationRecord.retentionDays,
          }),
        }),
      ],
      body: html`<div class="cb notes">
          <p>
            <strong>What it can say.</strong> The moments a law decided something by itself, which are two: a lookup
            refused before any search provider was contacted, and a refusal to confirm or deny which laws are
            withheld. Those are the places where the application knows which law it was holding.
          </p>
          <p>
            <strong>What it cannot say.</strong> Anything about the model's own judgement. When she declines
            something herself, no single law can be named for it: every law is in what she is told, and which one
            she weighed cannot be known from outside. Those refusals leave no entry, and not a guessed one.
          </p>
        </div>
        <div class="cb">
          <p>
            <strong>${plural(invocationTotal, 'entry', 'entries')}</strong>${record.enabled
              ? invocationTotal > 25
                ? ', the newest 25 below.'
                : invocations.length === 0
                  ? '. One appears the first time the application refuses something by a law.'
                  : '.'
              : '. The record is switched off.'}
          </p>
        </div>
        ${invocations.length > 0
          ? table(
              ['Law', 'What was decided', 'When'],
              invocations.slice(0, 25).map(
                (entry) => html`<tr>
                  <td>
                    <a href="/character/book/law/${encodeURIComponent(entry.ruleId)}"><code>${entry.ruleId}</code></a>
                  </td>
                  <td>
                    ${DECISIONS[entry.kind] ?? entry.kind}${entry.category
                      ? html` <span class="mut">(${entry.category})</span>`
                      : null}
                  </td>
                  <td class="mut">${fmtDate(entry.occurredAt.toISOString())}</td>
                </tr>`,
              ),
              520,
            )
          : null}`,
    });

    const unclaimed =
      orphans.length > 0
        ? section({
            title: 'Laws no chapter reads',
            id: 'unclaimed',
            purpose: `${plural(orphans.length, 'law she may quote is', 'laws she may quote are')} claimed by no chapter, and so never read out. That is a choice if you made it and a fault if you did not.`,
            scope: 'all',
            body: html`<div class="cb">
              <p>
                To have one read out, add the beginning of its id to "Laws in this chapter" under the Advanced of a
                chapter below.
              </p>
              <p class="beat-laws">
                ${orphans.map(
                  (rule) =>
                    html`<a href="/character/book/law/${encodeURIComponent(rule.id)}"><code>${rule.id}</code></a> `,
                )}
              </p>
            </div>`,
          })
        : null;

    reply.type('text/html');
    return page({
      title: 'The Recital',
      active: 'character:recital',
      csrfToken: csrf,
      head: html`<script src="/assets/admin-image-upload.js" defer></script>`,
      body: html`
        ${pageHead('character:recital')} ${flash(req.query)} ${answers} ${reading} ${byName} ${recordSection}
        ${unclaimed}
        ${chapters.map((chapter) =>
          chapterSection(chapter, held.get(chapter.id) ?? 0, readPer.get(chapter.id) ?? 0, csrf),
        )}
      `,
    });
  });

  app.post<{ Body: Record<string, unknown> }>('/book/recital/settings', async (req, reply) => {
    // The clamping is `normalizeRecitalSettings`'s, not this route's. One place decides what a
    // legal bound is, and it is the one a hand-crafted POST also goes through.
    const actor = req.session?.username ?? 'unknown';
    await ctx.interaction.save(
      {
        ...ctx.interaction.get(),
        recital: {
          mode: bodyString(req.body, 'mode'),
          maxMessages: bodyString(req.body, 'maxMessages'),
          pacingMs: bodyString(req.body, 'pacingMs'),
        },
      },
      actor,
    );
    return reply.redirect(`${RECITAL}?saved=1#answers`);
  });

  app.post<{ Body: Record<string, unknown> }>('/book/recital/story', async (req, reply) => {
    const actor = req.session?.username ?? 'unknown';
    await ctx.interaction.save(
      {
        ...ctx.interaction.get(),
        bookScene: { enabled: 'storyEnabled' in req.body },
      },
      actor,
    );
    return reply.redirect(`${RECITAL}?saved=1#by-name`);
  });

  app.post<{ Body: Record<string, unknown> }>('/book/recital/record', async (req, reply) => {
    const actor = req.session?.username ?? 'unknown';
    await ctx.interaction.save(
      {
        ...ctx.interaction.get(),
        invocationRecord: {
          enabled: 'recordEnabled' in req.body,
          retentionDays: bodyString(req.body, 'recordRetention'),
        },
      },
      actor,
    );
    return reply.redirect(`${RECITAL}?saved=1#record`);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/book/recital/chapter/:id',
    async (req, reply) => {
      const at = `#chapter-${encodeURIComponent(req.params.id)}`;
      const titleEn = bodyString(req.body, 'titleEn').trim();
      const titleDe = bodyString(req.body, 'titleDe').trim();
      const fallbackEn = bodyString(req.body, 'fallbackEn').trim();
      const fallbackDe = bodyString(req.body, 'fallbackDe').trim();
      if (!titleEn || !titleDe) {
        return reply.redirect(
          `${RECITAL}?error=` + encodeURIComponent('A chapter needs a title in both languages.') + at,
        );
      }
      if (!fallbackEn || !fallbackDe) {
        // Refused rather than defaulted. An empty fallback is a chapter that reads as a bare
        // list of rules the day the model is down, which is the failure this field exists for.
        return reply.redirect(
          `${RECITAL}?error=` +
            encodeURIComponent(
              'A chapter needs its fallback line in both languages. It is what she reads when the model fails.',
            ) +
            at,
        );
      }
      const ok = await updateRecitalChapter(ctx.db, req.params.id, {
        titleEn,
        titleDe,
        rulePrefixes: bodyString(req.body, 'rulePrefixes')
          .split(',')
          .map((prefix) => prefix.trim())
          .filter(Boolean),
        fallbackEn,
        fallbackDe,
        enabled: 'enabled' in req.body,
      });
      if (!ok) {
        return reply.redirect(`${RECITAL}?error=` + encodeURIComponent('No such chapter.'));
      }
      return reply.redirect(`${RECITAL}?saved=1${at}`);
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/book/recital/chapter/:id/image',
    {
      // Base64 inflates by a third, so the body has to hold more than the file limit. Set on
      // THIS route only: every other admin form is small, and a console-wide limit this size
      // would be a gift to anybody who found an unauthenticated POST.
      bodyLimit: Math.ceil(ASSET_MAX_BYTES * 1.4) + 4096,
    },
    async (req, reply) => {
      const at = `#chapter-${encodeURIComponent(req.params.id)}`;
      const encoded = bodyString(req.body, 'imageData');
      if (!encoded) {
        return reply.redirect(
          `${RECITAL}?error=` + encodeURIComponent('No file arrived. Choose one and try again.') + at,
        );
      }
      try {
        const stored = await storeChapterImage(ctx.cfg.assetRoot, Buffer.from(encoded, 'base64'));
        await setRecitalChapterImage(ctx.db, req.params.id, stored.relativePath);
        return reply.redirect(`${RECITAL}?saved=1${at}`);
      } catch (err) {
        // An AssetError is the operator's problem to see and fix (not an image, too big);
        // anything else is ours, and is logged as well as shown.
        if (!(err instanceof AssetError)) {
          log.error(
            `Chapter image upload failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        return reply.redirect(
          `${RECITAL}?error=` + encodeURIComponent(err instanceof Error ? err.message : String(err)) + at,
        );
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/book/recital/chapter/:id/image/clear',
    async (req, reply) => {
      // The row is cleared; the file is left on disk. Deleting it would be the one destructive
      // operation on this page, and an operator who clears an image by accident would rather
      // re-assign it than re-find it. Asset files are operator-supplied and few.
      await setRecitalChapterImage(ctx.db, req.params.id, null);
      return reply.redirect(`${RECITAL}?saved=1#chapter-${encodeURIComponent(req.params.id)}`);
    },
  );

  /** Serves a chapter's image to the console, by CHAPTER id and never by path. */
  app.get<{ Params: { id: string } }>(
    '/book/recital/chapter/:id/image',
    async (req, reply) => {
      const chapter = (await listRecitalChapters(ctx.db)).find((c) => c.id === req.params.id);
      if (!chapter?.imagePath) return reply.code(404).send('No image for that chapter.');
      try {
        // Addressed by chapter id, resolved through the guard, and never taken from a query
        // parameter: the same rule the media console follows (CCB-S3-013 §4).
        return await reply
          .type('image/jpeg')
          .send((await import('node:fs')).createReadStream(
            resolveAssetPath(ctx.cfg.assetRoot, chapter.imagePath),
          ));
      } catch (err) {
        log.warn(
          `Chapter image ${chapter.imagePath} could not be served: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return reply.code(404).send('That image could not be read.');
      }
    },
  );
}
