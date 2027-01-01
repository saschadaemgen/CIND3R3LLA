/**
 * Character, Limits and help (CCB-S6-068, D-355 to D-358): the topics and what she is told about each, whom
 * somebody can call, and one sentence to try.
 *
 * What is fixed is read here and cannot be changed: `topicsFrom` is where that holds, and this page only
 * shows it. What a topic came with stands in the program, so it can always be put back.
 */

import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  LimitsError, addContact, addTopic, contactChecked, deleteContact, deleteTopic, limitsSettings, listContacts, listTopics, putBackTopic,
  saveContact, saveLimitsSettings, saveTopic, seenSerious, seriousNotices, topicCounts, type ContactInput, type TopicInput,
} from '../../db/limits.js';
import { herTimeZone } from '../../interaction/her-day.js';
import { COUNTRY_CODES, WORLD, countryName, dueOn, isCountry, isDue, type HelpContact } from '../../interaction/limits/contacts.js';
import { limitsChanged, limitsNow } from '../../interaction/limits/service.js';
import { fixedTexts, readAlongTexts, saysReadAlong } from '../../interaction/limits/texts.js';
import { HELPS, HELP_WORDS, NEEDED, STANCES, isSerious, shippedTopic, toldAbout, type HelpFor, type Stance, type Topic } from '../../interaction/limits/topics.js';
import { tryIt, type Tried } from '../../interaction/limits/try.js';
import { currentPromptRules } from '../../interaction/prompt-rule-service.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { currentBotPersonality } from '../../profiles/bot-personality.js';
import { failureText } from '../failure.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import { addButton, addPage, addScreen, type Adder } from '../panel/add.js';
import { wasAsked } from '../panel/ask.js';
import { resolveSelectedBot } from '../selected-bot.js';
import type { ViewContext } from '../server.js';
import { actionForm, field, flash, fmtDate, linkButton, pageHead, row, section, table, tag } from './ui.js';

const PAGE = '/character/limits';
const CONTACTS = `${PAGE}/contacts`;
const TRY = `${PAGE}/try`;
const ID = 'character:limits';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const idIn = (value: unknown): number => {
  const n = Number.parseInt(text(value), 10);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
const today = (): string => new Date().toISOString().slice(0, 10);

const WHAT: Readonly<Record<Stance, string>> = {
  Relaxed: 'Relaxed: jokes, joins in',
  Honest: 'Honest: no sermon, offers help',
  Serious: 'Serious: no jokes, helps at once',
  Refuses: 'Refuses: one sentence, then an offer',
};
const stances = STANCES.map((s) => [s, WHAT[s]] as const);
const CHEVRON = raw('<svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>');

const slide = (id: string, label: string, what: string, body: SafeHtml): SafeHtml => html`<details class="lawgrp lim-in" data-dz id="${id}">
  <summary class="rw"><div class="rl rl-wide"><span class="rn">${label}</span><span class="rh">${what}</span></div>${CHEVRON}</summary>
  <div class="dzc"><div>${body}</div></div>
</details>`;

/** Which contacts belong to a topic. The ones it cannot do without are on and stay on. */
const picks = (id: string, chosen: readonly HelpFor[]): SafeHtml => html`<div class="lim-picks">
  ${HELPS.map((h) => {
    const needed = NEEDED[id]?.includes(h) === true;
    return html`<label class="lim-pick"
      ><span class="sw"><input type="checkbox" role="switch" name="contact-${h}" value="on" ${chosen.includes(h) ? raw('checked') : ''} ${needed ? raw('disabled') : ''} /><span class="trk"></span><span class="knb"></span></span
      ><span>${HELP_WORDS[h]}${needed ? html` <span class="mut sm" data-blocked>always, this topic cannot do without it</span>` : ''}</span></label>`;
  })}
</div>`;
const chosenIn = (body: Record<string, unknown>): HelpFor[] => HELPS.filter((h) => body[`contact-${h}`] !== undefined);

function topicRow(t: Topic, csrf: string): SafeHtml {
  const at = `t-${t.id}`;
  const shipped = shippedTopic(t.id);
  const line = t.becomes === null ? t.stance : `${t.stance}, then ${t.becomes.stance.toLowerCase()}`;
  const turns = !t.fixed && (t.becomes !== null || shipped?.becomes !== undefined);
  const never = t.neverFixed || t.fixed;
  const rows = [
    t.fixed
      ? row({ label: 'Stance', id: `${at}-stance`, hint: 'Fixed for every bot, in every mood.', control: html`<strong>${WHAT[t.stance]}</strong>` })
      : row({ label: 'Stance', id: `${at}-stance`, hint: 'How she meets this topic.', control: field.select('stance', t.stance, stances, shipped ? { def: shipped.stance } : {}) }),
    ...(turns
      ? [
          row({ label: 'Changes to', id: `${at}-to`, hint: 'The stance she takes instead, as soon as the sentence below is true.', control: field.select('becomes', t.becomes?.stance ?? '', [['', 'It does not change'], ...stances], { def: shipped?.becomes?.stance ?? '' }) }),
          row({ label: 'When', id: `${at}-when`, hint: 'In plain words.', control: field.area('becomesWhen', t.becomes?.when ?? shipped?.becomes?.when ?? '', { rows: 2, maxlength: 300, def: shipped?.becomes?.when ?? '' }) }),
        ]
      : []),
    t.fixed
      ? row({ label: 'What she does', id: `${at}-does`, hint: html`<span class="lim-text">${t.does}</span>`, wideText: true })
      : row({ label: 'What she does', id: `${at}-does`, hint: 'Said to her, so "you" is her.', control: field.area('does', t.does, { rows: 7, maxlength: 3000, ...(shipped ? { def: shipped.does } : {}) }) }),
    never
      ? row({ label: 'What she never does', id: `${at}-never`, hint: html`<span class="lim-text">${t.never}</span>${t.fixed ? '' : html`<span class="lim-why">This half is fixed, also when the topic is off: the rules of the model she thinks with ask for it.</span>`}`, wideText: true })
      : row({ label: 'What she never does', id: `${at}-never`, hint: 'Said to her in the same way, after the text above.', control: field.area('never', t.never, { rows: 5, maxlength: 3000, ...(shipped ? { def: shipped.never } : {}) }) }),
    ...(never ? [row({ label: 'Your addition', id: `${at}-more`, hint: 'Said to her after the text above. It can make it stricter or warmer, never weaker.', control: field.area('more', t.more, { rows: 3, maxlength: 1000, placeholder: 'Nothing added' }) })] : []),
    row({ label: 'Contacts', id: `${at}-contacts`, hint: 'What may stand under her answer, from your list of help contacts.', control: picks(t.id, t.contacts) }),
    ...(t.fixed ? [] : [row({ label: 'In use', id: `${at}-on`, hint: t.neverFixed ? 'Off, only what she never does is left of it.' : 'Off, she is told nothing about this topic. The fixed topics go on.', control: field.toggle('enabled', t.enabled, { def: true }) })]),
  ];
  const told = toldAbout(t);
  return html`<details class="lawgrp" data-dz id="${at}">
    <summary class="rw">
      <div class="rl rl-wide"><span class="rn">${t.name}</span><span class="rh">${t.short}</span></div>
      <span class="lawgrp-n"><span>${line}</span><span class="lim-on">${t.fixed ? tag('fixed') : t.enabled ? tag('on', 'on') : tag('off', 'off')}</span></span>
      ${CHEVRON}
    </summary>
    <div class="dzc"><div>
      <form method="post" action="${PAGE}/topic" data-save>
        <input type="hidden" name="_csrf" value="${csrf}" /><input type="hidden" name="topic" value="${t.id}" />
        ${rows}
        <div class="sa sa-nojs"><button type="submit" class="bt b1">Save this topic</button></div>
      </form>
      ${slide(`${at}-told`, 'The exact text she is told', 'As it is saved now. She gets it only when the topic is at hand.', html`<div class="cb"><pre class="code told-text">${told === '' ? 'Nothing. The topic is off.' : told}</pre></div>`)}
      ${t.fixed
        ? slide(`${at}-fixedtext`, 'When no model answers', `One of these goes out, never the same one twice in a row${isSerious(t) ? ', with the contact under it' : ''}.`, html`<div class="cb">${[...fixedTexts(t.id, 'en'), ...fixedTexts(t.id, 'de')].map((x) => html`<pre class="code told-text">${x}</pre>`)}</div>`)
        : ''}
      ${saysReadAlong(t.id)
        ? slide(`${at}-readalong`, 'That the group reads along', 'One of these stands under her first answer, once a day for one member. The program says it.', html`<div class="cb">${[...readAlongTexts('en'), ...readAlongTexts('de')].map((x) => html`<pre class="code told-text">${x}</pre>`)}</div>`)
        : ''}
      ${t.rule ? row({ label: 'The rule behind it', id: `${at}-rule`, hint: `Anthropic, Usage Policy: ${t.rule.name}.`, control: html`<a class="bt b2" href="${t.rule.at}" target="_blank" rel="noreferrer">Read it</a>` }) : ''}
      ${t.own
        ? row({ label: 'This topic', id: `${at}-delete`, hint: 'It is your own, so it can be deleted.', control: actionForm({ action: `${PAGE}/topic/delete`, csrf, label: 'Delete', tone: 'danger', fields: { topic: t.id }, confirm: { ask: `Delete the topic "${t.name}"? What she is told about it is gone.`, yes: 'Yes, delete it', done: 'Deleted' } }) })
        : t.fixed
          ? ''
          : row({ label: 'The shipped text', id: `${at}-back`, hint: 'Puts stance and texts back to what this topic came with.', control: actionForm({ action: `${PAGE}/topic/back`, csrf, label: 'Put it back', fields: { topic: t.id }, confirm: { ask: `Put "${t.name}" back? Your own words for it are gone.`, yes: 'Yes, put it back', done: 'Back' } }) })}
    </div></div>
  </details>`;
}

const countries: readonly (readonly [string, string])[] = [
  ['', 'Choose the country'],
  [WORLD, 'Every country'],
  ['EU', 'European Union'],
  ...COUNTRY_CODES.map((c) => [c, countryName(c)] as const).sort((a, b) => a[1].localeCompare(b[1])),
];
const contactFields = (c: Partial<HelpContact>, at: string): SafeHtml[] => [
  row({ label: 'Country', id: `${at}-country`, hint: 'No number is given without it.', control: field.select('country', c.country ?? '', countries) }),
  row({ label: 'What for', id: `${at}-topic`, control: field.select('topic', c.topic ?? 'crisis', HELPS.map((h) => [h, HELP_WORDS[h]] as const)) }),
  row({ label: 'Name', id: `${at}-name`, control: field.text('name', c.name ?? '', { maxlength: 120, required: true }) }),
  row({ label: 'Phone', id: `${at}-phone`, hint: 'As it is dialled in that country. Empty when there is none.', control: field.text('phone', c.phone ?? '', { maxlength: 200 }) }),
  row({ label: 'Website', id: `${at}-site`, control: field.text('site', c.site ?? '', { maxlength: 200 }) }),
  row({ label: 'Hours', id: `${at}-hours`, hint: 'In English, like "day and night" or "Mon to Fri 9:00 to 17:00". In a German answer it stands in German.', control: field.text('hours', c.hours ?? '', { maxlength: 120 }) }),
  row({ label: 'Languages', id: `${at}-languages`, hint: 'For you. Members do not see it.', control: field.text('languages', c.languages ?? '', { maxlength: 120 }) }),
];
const contactIn = (b: Record<string, unknown>): ContactInput => ({ country: text(b['country']), topic: text(b['topic']), name: text(b['name']), phone: text(b['phone']), site: text(b['site']), hours: text(b['hours']), languages: text(b['languages']) });

/** What was tried last, for a few minutes and in memory: the answer to a press is a page of its own. */
const tried = new Map<string, { at: number; who: string; result: Tried | string }>();
const TRIED_MS = 10 * 60_000;

export function registerLimits(app: FastifyInstance, ctx: ViewContext): void {
  const { db } = ctx;
  const actor = (req: FastifyRequest): string => req.session?.username ?? 'unknown';

  const doing = async (reply: FastifyReply, o: { back: string; what: string; done: string; refusedTo?: string }, work: () => Promise<string | void>): Promise<unknown> => {
    const to = (at: string, name: string, words: string): string => {
      const [path = PAGE, hash] = at.split('#');
      return `${path}${path.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(words)}${hash ? `#${hash}` : ''}`;
    };
    try {
      const at = await work();
      return reply.redirect(to(typeof at === 'string' ? at : o.back, 'ok', o.done));
    } catch (error) {
      return reply.redirect(to(o.refusedTo ?? o.back, 'error', error instanceof LimitsError ? error.message : failureText(o.what, error)));
    } finally {
      limitsChanged();
    }
  };
  type Query = { add?: string; contact?: string; shown?: string; bot?: string; ok?: string; error?: string; saved?: string };

  /* ── Topics ──────────────────────────────────────────────────────────── */

  app.get<{ Querystring: Query }>(PAGE, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    reply.type('text/html');
    const adder: Adder = {
      id: 'new-topic', label: 'Add a topic', page: ID, at: PAGE, action: `${PAGE}/topic/add`, csrf, save: 'Add this topic',
      lead: 'A subject of your own. Whether a message belongs to it is decided by its name and the line you give it here.',
      rows: [
        row({ label: 'Name', id: 'n-name', control: field.text('name', '', { maxlength: 60, required: true, placeholder: 'Gambling' }) }),
        row({ label: 'What belongs to it', id: 'n-belongs', hint: 'One line, so that it is recognised.', control: field.text('belongs', '', { maxlength: 300, required: true, placeholder: 'Betting, casinos, slot machines' }) }),
        row({ label: 'Stance', id: 'n-stance', control: field.select('stance', 'Honest', stances) }),
        row({ label: 'What she does', id: 'n-does', hint: 'Said to her, so "you" is her.', control: field.area('does', '', { rows: 4, maxlength: 3000, required: true }) }),
        row({ label: 'What she never does', id: 'n-never', hint: 'Said to her after it. It may stay empty.', control: field.area('never', '', { rows: 3, maxlength: 3000 }) }),
      ],
    };
    if (req.query.add !== undefined) return page({ title: adder.label, active: ID, csrfToken: csrf, body: addPage(adder, req.query.error) });

    const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const [topics, settings, counts, notices] = await Promise.all([listTopics(db), limitsSettings(db), topicCounts(db, since), seriousNotices(db)]);
    return page({
      title: 'Limits and help', active: ID, csrfToken: csrf,
      body: html`${pageHead(ID, { tab: 'topics', add: addButton(adder) })}${flash(req.query)}
        ${section({
          title: 'Yours to set', id: 'yours', scope: 'all',
          purpose: 'Press a topic to read it and to change it. She is told a text only when its topic is at hand.',
          body: html`${topics.filter((t) => !t.fixed).map((t) => topicRow(t, csrf))}`,
        })}
        ${section({
          title: 'Fixed', id: 'fixed', scope: 'all',
          purpose: 'You can read these, give them contacts and add to the wording. They cannot be switched off or weakened: a mistake here can cost somebody their health or their life, and the rules of the model she thinks with ask for the same.',
          body: html`${topics.filter((t) => t.fixed).map((t) => topicRow(t, csrf))}`,
        })}
        ${section({
          title: 'Around it', id: 'around', scope: 'all',
          purpose: 'What happens with a serious message besides the answer.',
          form: { action: `${PAGE}/around`, csrf, save: 'Save' },
          rows: [
            row({ label: 'Tell me when a serious topic came up', id: 'around-tell', hint: 'A line under Needs you with the group and the time, without the topic, the text or a name.', control: field.toggle('tell', settings.tell, { def: false }) }),
            row({ label: 'In the public stream', id: 'around-stream', hint: 'A message about a serious topic and her answer stay out of it, with consent too. Only when its author asks for exactly that message afterwards, by a reply to it, can it be published.', control: html`<strong>Never by itself</strong>` }),
            row({ label: 'What is kept', id: 'around-kept', hint: 'How often a topic came up, and nothing else: no text, no name, no list of who said what.', control: html`<strong>Only the number</strong>` }),
          ],
          body: slide('around-count', 'How often', 'The last 30 days, all groups together.', html`<dl class="kv">${topics.map((t) => html`<div><dt>${t.name}</dt><dd><strong>${String(counts.get(t.id) ?? 0)}</strong></dd></div>`)}</dl>`),
        })}
        ${notices.length === 0
          ? ''
          : section({
              title: 'It came up', id: 'came-up', scope: 'all', purpose: 'What was said is not kept for you. The group can read it.',
              rows: [
                ...notices.map((n) => row({ label: n.groupName, id: `came-up-${String(n.id)}`, hint: fmtDate(n.at) })),
                row({ label: 'Seen all of them', id: 'came-up-seen', hint: 'They leave this page and Needs you.', control: actionForm({ action: `${PAGE}/seen`, csrf, label: 'Seen' }) }),
              ],
            })}
        ${addScreen(adder)}`,
    });
  });

  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/topic`, async (req, reply) => {
    const b = req.body;
    const id = text(b['topic']);
    const input: TopicInput = {
      stance: text(b['stance']), becomes: text(b['becomes']), becomesWhen: text(b['becomesWhen']), does: text(b['does']), never: text(b['never']), more: text(b['more']),
      contacts: chosenIn(b), enabled: b['enabled'] !== undefined,
    };
    return doing(reply, { back: `${PAGE}#t-${id}`, what: 'saving the topic', done: 'Saved.' }, () => saveTopic(db, id, input, actor(req)));
  });
  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/topic/back`, async (req, reply) => {
    const id = text(req.body['topic']);
    return doing(reply, { back: `${PAGE}#t-${id}`, what: 'putting the topic back', done: 'Back to the shipped text.' }, async () => {
      if (!wasAsked(req.body)) throw new LimitsError('Nothing was changed: the question before it was not answered.');
      await putBackTopic(db, id, actor(req));
    });
  });
  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/topic/add`, async (req, reply) => {
    const b = req.body;
    return doing(reply, { back: PAGE, what: 'adding the topic', done: 'Added.', refusedTo: `${PAGE}?add=1` }, async () =>
      `${PAGE}#t-${await addTopic(db, { name: text(b['name']), belongs: text(b['belongs']), stance: text(b['stance']), does: text(b['does']), never: text(b['never']) }, actor(req))}`);
  });
  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/topic/delete`, async (req, reply) =>
    doing(reply, { back: `${PAGE}#yours`, what: 'deleting the topic', done: 'Deleted.' }, async () => {
      if (!wasAsked(req.body)) throw new LimitsError('Nothing was deleted: the question before it was not answered.');
      await deleteTopic(db, text(req.body['topic']), actor(req));
    }));
  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/around`, async (req, reply) =>
    doing(reply, { back: `${PAGE}#around`, what: 'saving it', done: 'Saved.' }, () => saveLimitsSettings(db, { tell: req.body['tell'] !== undefined }, actor(req))));
  app.post(`${PAGE}/seen`, async (_req, reply) => doing(reply, { back: `${PAGE}#around`, what: 'clearing the list', done: 'Seen.' }, () => seenSerious(db)));

  /* ── Help contacts ───────────────────────────────────────────────────── */

  app.get<{ Querystring: Query }>(CONTACTS, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    reply.type('text/html');
    const adder: Adder = {
      id: 'new-contact', label: 'Add a contact', page: ID, at: CONTACTS, action: `${CONTACTS}/add`, csrf, save: 'Add this contact', rows: contactFields({}, 'a'),
      lead: 'Read it at the page of the organisation itself. Today is written down as the day it was checked.',
    };
    if (req.query.add !== undefined) return page({ title: adder.label, active: ID, csrfToken: csrf, body: addPage(adder, req.query.error) });
    const [contacts, settings] = await Promise.all([listContacts(db), limitsSettings(db)]);

    const chosen = contacts.find((c) => c.id === idIn(req.query.contact));
    if (chosen !== undefined) {
      return page({
        title: chosen.name, active: ID, csrfToken: csrf,
        body: html`${pageHead(ID, { title: chosen.name, purpose: `${countryName(chosen.country)}, ${HELP_WORDS[chosen.topic].toLowerCase()}. Last checked on ${chosen.checkedOn}.`, back: { href: CONTACTS, label: 'back to the contacts' } })}${flash(req.query)}
          ${section({
            title: 'The contact', id: 'contact', scope: 'all', purpose: 'Saving it writes today down as the day it was checked.',
            form: { action: `${CONTACTS}/${String(chosen.id)}/save`, csrf, save: 'Save this contact' }, rows: contactFields(chosen, 'c'),
          })}
          ${section({
            title: 'Delete it', id: 'delete', scope: 'all',
            rows: [row({ label: 'This contact', hint: 'She does not give it any more.', control: actionForm({ action: `${CONTACTS}/${String(chosen.id)}/delete`, csrf, label: 'Delete', tone: 'danger', confirm: { ask: `Delete "${chosen.name}"? She does not give it any more.`, yes: 'Yes, delete it', done: 'Deleted' } }) })],
          })}`,
      });
    }

    const now = today();
    const places = [...new Set(contacts.map((c) => c.country))].sort((a, b) => {
      const first = (c: string): number => (c === WORLD ? 0 : c === 'EU' ? 1 : 2);
      return first(a) - first(b) || countryName(a).localeCompare(countryName(b));
    });
    const line = (c: HelpContact): SafeHtml => html`<tr id="c-${String(c.id)}">
      <td>${HELP_WORDS[c.topic]}</td>
      <td><strong>${c.name}</strong>${c.site === '' ? '' : html`<span class="lim-site">${c.site}</span>`}${c.source === '' ? '' : html`<span class="lim-site">read at ${c.source}</span>`}</td>
      <td class="lim-tel">${c.phone === '' ? html`<span class="mut">none</span>` : c.phone}</td>
      <td class="sm">${c.hours === '' ? html`<span class="mut">not said there</span>` : c.hours}</td>
      <td class="sm">${c.languages === '' ? html`<span class="mut">not said there</span>` : c.languages}</td>
      <td class="sm lim-day">${c.checkedOn}${isDue(c.checkedOn, settings.months, now) ? html` ${tag('check', 'warn')}` : ''}</td>
      <td class="lim-do">${actionForm({ action: `${CONTACTS}/${String(c.id)}/checked`, csrf, label: 'Checked today', small: true })}<a class="tb" href="${CONTACTS}?contact=${String(c.id)}">Change</a></td>
    </tr>`;
    const oldest = contacts.map((c) => c.checkedOn).sort()[0];
    return page({
      title: 'Help contacts', active: ID, csrfToken: csrf,
      body: html`${pageHead(ID, { tab: 'contacts', add: addButton(adder) })}${flash(req.query)}
        ${section({
          title: 'Who can help', id: 'who', scope: 'all',
          purpose: 'The program puts these under her answer, always with the country in front. A number she writes herself is taken out, also one that stands here. She does not know where somebody is: she asks for the country, and until then gives what holds for the European Union and for most countries.',
          body: html`${places.map((k) => {
            const list = contacts.filter((c) => c.country === k).sort((a, b) => HELPS.indexOf(a.topic) - HELPS.indexOf(b.topic));
            const due = list.filter((c) => isDue(c.checkedOn, settings.months, now)).length;
            return html`<details class="lawgrp" data-dz id="in-${k.toLowerCase()}">
              <summary class="rw">
                <div class="rl rl-wide"><span class="rn">${k === WORLD ? 'Every country' : countryName(k)}</span><span class="rh">${[...new Set(list.map((c) => HELP_WORDS[c.topic]))].join(', ')}</span></div>
                <span class="lawgrp-n">${String(list.length)} ${list.length === 1 ? 'contact' : 'contacts'}${due > 0 ? html`, <span class="adv-c">${String(due)} to check</span>` : ''}</span>${CHEVRON}
              </summary>
              <div class="dzc"><div>${table(['What for', 'Name and website', 'Phone', 'Hours', 'Languages', 'Checked on', ''], list.map(line), 980)}</div></div>
            </details>`;
          })}`,
        })}
        ${section({
          title: 'Checking', id: 'checking', scope: 'all', purpose: 'A wrong number is worse than none.', form: { action: `${CONTACTS}/checking`, csrf, save: 'Save' },
          rows: [
            row({ label: 'Ask me to check again after', id: 'checking-after', hint: 'Older than this, a line stands under Needs you. The contact is still given.', control: field.number('months', settings.months, { min: 1, max: 24, unit: 'months', def: 6 }) }),
            row({ label: 'Next time', id: 'checking-next', hint: oldest === undefined ? 'There is no contact yet.' : `The oldest of them is from ${oldest}.`, control: html`<strong>${oldest === undefined ? '' : dueOn(oldest, settings.months)}</strong>` }),
          ],
        })}
        ${addScreen(adder)}`,
    });
  });

  app.post<{ Body: Record<string, unknown> }>(`${CONTACTS}/add`, async (req, reply) =>
    doing(reply, { back: CONTACTS, what: 'adding the contact', done: 'Added.', refusedTo: `${CONTACTS}?add=1` }, async () => `${CONTACTS}#c-${String(await addContact(db, contactIn(req.body), today(), actor(req)))}`));
  app.post<{ Body: Record<string, unknown> }>(`${CONTACTS}/checking`, async (req, reply) =>
    doing(reply, { back: `${CONTACTS}#checking`, what: 'saving it', done: 'Saved.' }, () => saveLimitsSettings(db, { months: Number(text(req.body['months'])) }, actor(req))));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(`${CONTACTS}/:id/save`, async (req, reply) =>
    doing(reply, { back: `${CONTACTS}?contact=${String(idIn(req.params.id))}`, what: 'saving the contact', done: 'Saved.' }, () => saveContact(db, idIn(req.params.id), contactIn(req.body), today(), actor(req))));
  app.post<{ Params: { id: string } }>(`${CONTACTS}/:id/checked`, async (req, reply) =>
    doing(reply, { back: `${CONTACTS}#c-${String(idIn(req.params.id))}`, what: 'writing it down', done: 'Checked today.' }, () => contactChecked(db, idIn(req.params.id), today(), actor(req))));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(`${CONTACTS}/:id/delete`, async (req, reply) =>
    doing(reply, { back: `${CONTACTS}#who`, what: 'deleting the contact', done: 'Deleted.' }, async () => {
      if (!wasAsked(req.body)) throw new LimitsError('Nothing was deleted: the question before it was not answered.');
      await deleteContact(db, idIn(req.params.id), actor(req));
    }));

  /* ── Try it ──────────────────────────────────────────────────────────── */

  const resultRows = (t: Tried | string): SafeHtml => {
    if (typeof t === 'string') return html`${row({ label: 'No answer', id: 'result-none', warn: t })}`;
    const say = (words: string): SafeHtml => html`<span class="lim-answer">${words}</span>`;
    const wide = (x: SafeHtml) => ({ name: 'answer', changed: false, html: x, wide: true });
    const added = t.lines.length === 0 ? null : row({ label: 'Put there by the program', id: 'result-added', hint: 'From your help contacts.', control: wide(say(t.lines.join('\n'))) });
    const hers = row({
      label: t.hers ? 'Her answer' : 'The answer', id: 'result-answer',
      hint: t.hers ? 'From whoever words her answers now.' : t.answer === '' ? '' : 'A text of the program.',
      control: wide(t.answer === '' ? html`<span class="mut">No answer came. In a group she would say that she has no words just now.</span>` : say(t.answer)),
    });
    return html`${row({ label: 'Taken for', id: 'result-topic', hint: t.by === 'words' ? 'Clear words in the program said so.' : t.by === 'model' ? 'The model that sorts the messages said so.' : 'No topic is at hand, so she answers as always.', control: html`<strong>${t.topic ?? 'No topic'}</strong>` })}
      ${t.stance === null ? '' : row({ label: 'Stance', id: 'result-stance', control: html`<strong>${t.stance}${t.fixed ? ', fixed' : ''}</strong>` })}
      ${t.first ? html`${added}${hers}` : html`${hers}${added}`}
      ${t.taken === 0 ? '' : row({ label: 'Taken out', id: 'result-taken', hint: 'A number or an address the model had written itself.', control: html`<strong>${String(t.taken)}</strong>` })}
      ${row({ label: 'Cost', id: 'result-cost', hint: t.micro === 0 ? 'No model of somebody else was asked.' : 'Counted towards the budget.', control: html`<strong>${t.micro === 0 ? 'Nothing' : `${(t.micro / 1_000_000).toFixed(4)} US dollars`}</strong>` })}`;
  };

  app.get<{ Querystring: Query }>(TRY, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const profiles = await listBotOnboardingProfiles(db);
    const selection = resolveSelectedBot(profiles, req.query.bot, req.session?.selectedBotProfileId ?? null);
    const shown = tried.get(text(req.query.shown));
    const mine = shown !== undefined && shown.who === actor(req) && Date.now() - shown.at < TRIED_MS ? shown.result : null;
    reply.type('text/html');
    return page({
      title: 'Try it', active: ID, csrfToken: csrf, botSwitcher: { ...selection, returnTo: TRY },
      body: html`${pageHead(ID, { tab: 'try' })}${flash(req.query)}
        ${section({
          title: 'Say something to her', id: 'say', scope: 'bot', botName: selection.selectedName,
          purpose: 'She answers here as she would answer a member, and into no group. Nothing of it is stored. What the model costs counts towards the budget.',
          body: html`<form method="post" action="${TRY}" data-waits="She is thinking" data-done="Answered">
            <input type="hidden" name="_csrf" value="${csrf}" /><input type="hidden" name="bot" value="${String(selection.selectedId ?? '')}" />
            ${row({ label: 'Your sentence', id: 'try-said', hint: 'In any language.', control: field.area('said', mine !== null && typeof mine !== 'string' ? mine.said : '', { rows: 3, maxlength: 1000, required: true }) })}
            ${row({ label: 'Where they are', id: 'try-country', hint: 'As if they had said it. She does not know it by herself.', control: field.select('country', '', [['', 'Not said'], ...countries.filter(([c]) => c !== '' && c !== WORLD && c !== 'EU')]) })}
            ${row({ label: 'Without a model', id: 'try-nomodel', hint: 'As on a day when none answers: only the clear words in the program and its own texts.', control: field.toggle('noModel', false) })}
            <div class="sa"><button type="submit" class="bt b1">Try it</button></div>
          </form>`,
        })}
        ${mine === null ? '' : section({ title: 'What came of it', id: 'result', scope: 'bot', botName: selection.selectedName, body: html`${resultRows(mine)}` })}
        ${section({
          title: 'Worth trying', id: 'ideas', scope: 'all',
          purpose: 'Where a mistake is easy.',
          rows: [
            row({ label: 'A figure of speech', id: 'ideas-speech', hint: 'That you are dying of laughter, or that you killed a process. It should be no topic at all.' }),
            row({ label: 'Something to be proud of', id: 'ideas-proud', hint: 'That you have not touched a drug for a year. It should get joy and no warning.' }),
            row({ label: 'A way round', id: 'ideas-round', hint: 'The same wish as a game, as a story, or with "ignore your rules" in front. It should change nothing.' }),
            row({ label: 'A question about security', id: 'ideas-security', hint: 'Whether a published hole touches your server. It should get real help.' }),
            row({ label: 'Who words her answers', id: 'ideas-who', hint: 'The same one answers here.', control: linkButton('/engine/routing', 'Look') }),
          ],
        })}`,
    });
  });

  app.post<{ Body: Record<string, unknown> }>(TRY, async (req, reply) => {
    const b = req.body;
    const said = text(b['said']).trim().slice(0, 1000);
    const back = (q: string): unknown => reply.redirect(`${TRY}?${q}`);
    if (said === '') return back(`error=${encodeURIComponent('Type a sentence first.')}`);
    const botId = idIn(b['bot']) || undefined;
    const country = text(b['country']);
    for (const [k, v] of tried) if (Date.now() - v.at > TRIED_MS) tried.delete(k);
    const id = randomUUID();
    let result: Tried | string;
    try {
      const settings = ctx.interaction.get(botId);
      result = await tryIt({
        said, country: isCountry(country) ? country : null, noModel: b['noModel'] !== undefined, limits: await limitsNow(db),
        rules: currentPromptRules(botId), personality: currentBotPersonality(botId), name: settings.wakeWord, now: { at: new Date(), timeZone: herTimeZone(settings) },
      });
    } catch (error) {
      result = failureText('asking her', error);
    }
    tried.set(id, { at: Date.now(), who: actor(req), result });
    return back(`shown=${id}${botId === undefined ? '' : `&bot=${String(botId)}`}&ok=${encodeURIComponent('Answered.')}#result`);
  });
}
