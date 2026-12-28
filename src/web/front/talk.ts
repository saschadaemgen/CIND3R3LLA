/**
 * The stream as a conversation (CCB-S6-048, D-314): bubbles, a member's on the left and hers on
 * the right, the days between them, and her latest exchange large at the top.
 *
 * It is a LOOK. What is shown is what the rows show: the same reads, the same selection, the same
 * publication gate. One post is one `<li class="item">` with the attributes the shared stream
 * client pages and reconciles by, so loading, withdrawing and refreshing work as they always did.
 *
 * WHAT A PAGE SHOWS TWICE. The question above an answer, "right now" and the best posts of a day
 * are copies of posts. Each carries `data-of` (the post) and `data-c` (what it held), and the page
 * asks for exactly these with every live check. A copy whose post is no longer public leaves.
 *
 * Without scripts it is a plain list of bubbles, nothing hidden, with the form for the filters.
 */

import { html, raw, type SafeHtml } from '../html.js';
import type { PublicItem } from '../../db/public-archive.js';
import type { StreamDay } from '../../db/stream-days.js';
import { dayIn } from '../../db/stream-days.js';
import { cut } from './cut.js';
import { FONT_FACE_CSS } from './fonts.js';
import { sizeLine, SIZE_SCRIPT } from './group-size.js';
import { viewAttr } from './full-view-kind.js';
import { palette, paletteCss } from './palette.js';
import { ARRIVE_SCRIPT } from './arrive.js';
import { PLAYER_SCRIPT } from './player.js';
import { FILTER_HEAD } from './filters.js';
import { MOTION_HEAD } from './motion.js';
import { SHARE_SCRIPT, sharePanel } from './share-panel.js';
import { channelMark, groupMark, MEGAPHONE, senderName, sourceUrl } from './sources.js';
import { SEAMLESS_HEIGHT_SCRIPT, TEASER_REPORT_SCRIPT, type SeamlessView } from './seamless.js';
import {
  COPY_SCRIPT,
  VIDEO_SCRIPT,
  documentHead,
  filterBar,
  itemLinks,
  itemMedia,
  itemReactions,
  listeningStream,
  renderBody,
  shareTitle,
  type CardOpts,
  type RenderContext,
} from './render.js';
import { talkCss } from './talk-css.js';
import { TALK_SCRIPT, TALK_STREAM_SCRIPT, TALK_WORDS, talkWords } from './talk-client.js';
import { THEME_TOGGLE, THEME_TOGGLE_SCRIPT } from '../theme.js';
import type { EmbedSettings } from '../../db/embeds.js';

/**
 * A script as it is sent: without its comments and its indentation, which are for whoever reads
 * this repository and not for every visitor's connection. Done once for each.
 */
const slimmed = new Map<string, string>();
export function slim(code: string): string {
  let out = slimmed.get(code);
  if (out === undefined) {
    out = code
      .replace(/^[ \t]*\/\/.*$/gm, '')
      .replace(/(^|[\s;{}(,])\/\*[\s\S]*?\*\//g, '$1')
      .replace(/^[ \t]+/gm, '')
      .replace(/\n{2,}/g, '\n');
    slimmed.set(code, out);
  }
  return out;
}

/** How many posts the teaser goes round with. */
export const TALK_TEASER_SIZE = 8;
/** Longer than this, "right now" shows the beginning and the whole post stays in the stream. */
const STAGE_MAX = 420;

export type TalkView = SeamlessView | 'page';

/** What only this look needs of a request. */
export interface TalkContext {
  view: TalkView;
  zone: string;
  days: readonly StreamDay[];
  /** The best rated of each ended day the first page reaches into. */
  nights: ReadonlyMap<string, readonly PublicItem[]>;
  /** Her latest exchange, or null while she said nothing public. */
  now: PublicItem | null;
  /** Something is chosen above the list, so "right now" is not on the page. */
  chosen: boolean;
  /** The look was asked for by `?look=new` and is not the stream's own yet. */
  preview: boolean;
  /** The website left room beside the frame for what glows (`&room=1`). */
  room: boolean;
  /** The label after her name stands on the stream's own pages only, as in the rows. */
  alwaysActs: boolean;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** "27 December", in the page's language, with the year only where it is another one. */
export function dayName(day: string, lang: string | undefined, today: string): string {
  const at = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return day;
  return new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(at);
}

function clockIn(iso: string, zone: string): string {
  const p = new Map(
    new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${pad(Number(p.get('hour') ?? 0))}:${pad(Number(p.get('minute') ?? 0))}`;
}

/** The day stands before the time wherever no midnight on the page says it (`.dated`). */
function when(it: PublicItem, o: BubbleOpts): SafeHtml {
  const day = dayIn(new Date(it.sentAt), o.zone);
  return html`<time datetime="${it.sentAt}" title="${dayName(day, o.lang, '')}, ${clockIn(it.sentAt, o.zone)} (${o.zone})"><span class="d" data-day="${day}">${dayName(day, o.lang, dayIn(new Date(), o.zone))}, </span>${clockIn(it.sentAt, o.zone)}</time>`;
}

export interface BubbleOpts extends CardOpts {
  basePath: string;
  zone: string;
  /** Added to the addresses of the pictures while the look is only looked at. */
  preview?: boolean;
  /** The stream's own page, where her name carries its label. */
  labelled?: boolean;
}

function initial(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? '?';
}

const look = (o: BubbleOpts, first = '?'): string => (o.preview ? `${first}look=new` : '');

/** The address of a face, or null where only the first letter can stand there. */
function faceOf(it: PublicItem, o: BubbleOpts): string | null {
  if (it.isBot) return `${o.basePath}/avatar${look(o)}`;
  if (it.picture) return `${o.basePath}/picture/${it.picture}${look(o)}`;
  if (it.look?.picture && it.channel) return sourceUrl(o.basePath, it.channel.publicId);
  return null;
}

function face(it: PublicItem, o: BubbleOpts): SafeHtml {
  const src = faceOf(it, o);
  return src
    ? html`<img class="ava" src="${src}" alt="" width="96" height="96" />`
    : html`<span class="ava ini" aria-hidden="true">${initial(it.senderDisplayName)}</span>`;
}

const ICONS = {
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 13v7h14v-7"/></svg>',
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4h13l-3 4.500 3 4.500H5"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9l7 7 7-7"/></svg>',
  find: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M16.500 16.500L21 21"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z"/></svg>',
  crown: '<svg viewBox="0 0 62 48" aria-hidden="true"><path d="M8 40h46M9 34L4 12l15 10L31 6l12 16 15-10-5 22z"/></svg>',
} as const;

/** Share and report, beside every bubble. Two `<details>`, so they work without scripts. */
function acts(it: PublicItem, o: BubbleOpts): SafeHtml {
  const t = talkWords(o.lang);
  const share = sharePanel(`${o.basePath}/m/${String(it.id)}`, shareTitle(it), { ...o.share, alwaysVisible: false }, o.lang, raw(ICONS.share));
  return html`<div class="acts">${share.action}<details class="report">
      <summary aria-label="${t.report}" title="${t.report}">${raw(ICONS.flag)}</summary>
      <form method="post" action="${o.basePath}/report">
        <input type="hidden" name="msg" value="${it.id}" />
        <label>${t.reason}
          <select name="reason">${t.reasons.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>
        <label>${t.note} <textarea name="note" maxlength="1000" rows="2"></textarea></label>
        <button type="submit">${t.send}</button>
      </form>
    </details></div>`;
}

/** Her song: the cover, the name, and the stream's own player with its bars above it. */
function song(it: PublicItem, o: BubbleOpts): SafeHtml {
  const s = it.song;
  if (!s) return html``;
  const url = `${o.basePath}/media/${String(it.id)}`;
  const by = s.artist ? ` by ${s.artist}` : '';
  return html`<div class="song well">${s.hasCover
      ? html`<img class="song-cover" src="${url}?part=cover" alt="Cover of ${s.title}${by}" width="176" height="240" loading="lazy"${raw(viewAttr(it))} />`
      : null}<div class="song-in"><p class="song-title">${s.title}${s.artist ? html`<span class="song-artist"><i> by </i>${s.artist}</span>` : null}</p>${s.hasAudio
      ? html`${equaliser(18)}<audio src="${url}?part=audio" controls preload="none" data-duration="${s.durationSeconds ?? ''}" aria-label="Play ${s.title}${by}"${raw(o.showDownload ? '' : ' controlslist="nodownload"')}></audio>`
      : null}</div></div>`;
}

export const equaliser = (n: number): SafeHtml =>
  html`<span class="eq" aria-hidden="true">${Array.from({ length: n }, () => raw('<i></i>'))}</span>`;

/** The parts of a bubble between the words and the foot. */
function attachment(it: PublicItem, o: BubbleOpts): SafeHtml | null {
  if (it.song) return html`<div class="st-seg">${song(it, o)}</div>`;
  const media = itemMedia(it, `${o.basePath}/media/${String(it.id)}`, o.showDownload, o.video);
  const links = itemLinks(it, o.video);
  const parts = `${media.toString()}${links.toString()}`.trim();
  return parts === '' ? null : html`<div class="st-seg">${raw(parts)}</div>`;
}

/** A post whose words are nothing but the address that stands as a link under them. */
const onlyAnAddress = (it: PublicItem): boolean =>
  it.links.length === 1 && it.textBody?.trim() === it.links[0]?.url;

function words(it: PublicItem): SafeHtml | null {
  if (onlyAnAddress(it)) return null;
  const body = renderBody(it).toString();
  return body === '' ? null : html`<div class="st-txt">${raw(body)}</div>`;
}

/** Name, quietly the group, the reactions, the time: one line, never a second. */
function foot(it: PublicItem, o: BubbleOpts): SafeHtml {
  const a = o.attribution;
  const label = it.isBot && o.labelled && a.enabled && a.label ? html` <span class="botlabel">${a.label}</span>` : null;
  const name = html`${senderName(it, o.lang)}${label}`;
  return html`<div class="st-foot"><b class="who">${label && a.url
      ? html`<a href="${a.url}" target="_blank" rel="noopener noreferrer">${name}</a>`
      : name}</b>${groupMark(it, o.lang)}${itemReactions(it, o.lang)}${when(it, o)}</div>`;
}

const marked = (it: PublicItem): SafeHtml => raw(` data-of="${String(it.id)}" data-c="${it.contentMarker}"`);

/** One message. `asked` is the question above an answer: a copy, so it says whose. */
export function bubble(it: PublicItem, o: BubbleOpts, part: 'own' | 'asked'): SafeHtml {
  const seg = attachment(it, o);
  return html`<div class="st-m ${it.isBot ? 'her ' : ''}${seg ? 'wide ' : ''}${part}"${part === 'asked' ? marked(it) : null}>
      <div class="st-bub"><div class="st-in">${words(it)}${seg}${foot(it, o)}</div><span class="st-med">${face(it, o)}</span></div>
      ${acts(it, o)}</div>`;
}

/** A channel does not chat, it announces: the wide form. */
function announcement(it: PublicItem, o: BubbleOpts): SafeHtml {
  const seg = attachment(it, o);
  return html`<div class="st-ch own${(it.textBody ?? '').length > 280 ? ' much' : ''}"><div class="pic"><i></i><i></i><i></i>${face(it, o)}</div>
      <div class="ch-in"><div class="ch-head">${raw(MEGAPHONE)}<b class="who">${senderName(it, o.lang)}</b><span>${channelWord(o.lang)}, ${when(it, o)}</span></div>
      ${words(it)}${seg}<div class="ch-foot">${itemReactions(it, o.lang)}${acts(it, o)}</div></div></div>`;
}
const channelWord = (lang: string | undefined): SafeHtml =>
  raw(channelMark(lang).toString().replace(/<svg.*?<\/svg>/s, ''));

export function renderTalkCards(items: readonly PublicItem[], o: BubbleOpts): SafeHtml {
  return html`${items.map((it) => {
    const asked = it.asked;
    const picture = it.type === 'image' && it.frame?.state === 'ready' && !asked && !it.isBot && !it.channelPost;
    return html`<li class="item${it.isBot ? ' from-bot' : it.channelPost ? ' from-channel' : ''}" id="msg-${it.id}" data-cursor="${it.cursor}" data-marker="${it.marker}" data-content="${it.contentMarker}" data-day="${dayIn(new Date(it.sentAt), o.zone)}" data-at="${String(Date.parse(it.sentAt))}"${asked ? raw(` data-q="${String(asked.id)}"`) : null}${picture ? raw(` data-pic="${it.textBody ? '1' : '0'}"`) : null}>
        ${it.channelPost ? announcement(it, o) : html`${asked ? bubble(asked, o, 'asked') : null}${bubble(it, o, 'own')}`}
      </li>`;
  })}`;
}

/* ── midnight ─────────────────────────────────────────────────────────────── */

const TICKS = Array.from({ length: 60 }, (_, i) => {
  const hour = i % 5 === 0;
  return `<path class="${hour ? 'h' : 'n'}" d="M150 ${hour ? '20v15' : '22v5'}" transform="rotate(${String(i * 6)} 150 150)"/>`;
}).join('');

/** What stands in the round frame of a loved post: its picture, or its writer. */
function loved(it: PublicItem, o: BubbleOpts): SafeHtml {
  const url = `${o.basePath}/media/${String(it.id)}`;
  const src =
    it.song?.hasCover === true
      ? `${url}?part=cover`
      : it.frame?.state === 'ready' && it.frame.kind === 'image'
        ? it.animation
          ? `${url}?part=still`
          : url
        : it.frame?.kind === 'video' && it.frame.preview
          ? `${url}?part=preview`
          : faceOf(it, o);
  const inner = src
    ? html`<img src="${src}" alt="" width="168" height="168" loading="lazy" />`
    : html`<span class="ava ini" aria-hidden="true">${initial(it.senderDisplayName)}</span>`;
  const t = talkWords(o.lang);
  // It leads to the post itself, in the full view where there is something to open.
  return html`<a class="love" href="${o.basePath}/m/${String(it.id)}" target="_blank" rel="noopener"${raw(viewAttr(it))} aria-label="${t.loved(it.senderDisplayName)}">${inner}</a>`;
}

/**
 * The end of a day, as a `<template>`: the page puts it between the days, wherever they meet in
 * what is loaded, and only while the list goes by time and nothing narrows it.
 */
export function nightTemplates(nights: ReadonlyMap<string, readonly PublicItem[]>, o: BubbleOpts): SafeHtml {
  const t = talkWords(o.lang);
  const today = dayIn(new Date(), o.zone);
  return html`${[...nights].map(([day, best]) => {
    const [first, second, third] = best;
    const order = [second, first, third].filter((x): x is PublicItem => x !== undefined);
    const name = dayName(day, o.lang, today);
    return html`<template class="night" data-day="${day}"><li class="st-mid" data-day="${day}">
      <div class="clock"><svg viewBox="0 0 300 300" aria-hidden="true">${raw(TICKS)}<path class="hd hh" d="M150 166V82"/><path class="hd hm" d="M150 172V48"/><circle cx="150" cy="150" r="8"/></svg></div>
      <div class="mid-say"><h2>${t.midnight}</h2><p data-over="${t.over(name, 0)}">${t.over(name, best.length)}</p></div>
      ${order.length > 0
        ? html`<div class="top">${order.map(
            (it) => html`<figure class="${it === first ? 'first' : ''}"${marked(it)}>${it === first ? raw(ICONS.crown) : null}${loved(it, o)}<figcaption><b>${it.senderDisplayName}</b>${itemReactions(it, o.lang)}</figcaption></figure>`,
          )}</div>`
        : null}
    </li></template>`;
  })}`;
}

/* ── right now ────────────────────────────────────────────────────────────── */

/** What somebody said, without the small print the application put under it. */
const ownWords = (it: PublicItem): string =>
  (it.textBody ?? '').split('\n').filter((_, i) => !(it.isBot && it.footLines.includes(i))).join('\n').trim();

/** The same post with only its beginning, for a place that is large and not long. */
function beginning(it: PublicItem): PublicItem {
  const text = ownWords(it);
  return text.length <= STAGE_MAX ? it : { ...it, textBody: `${cut(text, STAGE_MAX - 1).trimEnd()}…`, formatted: null, footLines: [] };
}

/** May this be her side of "right now": words of hers that answer somebody in public. */
export function speaks(it: PublicItem): boolean {
  return it.isBot && it.type === 'text' && !it.song && it.channel === null && !!it.textBody && it.asked != null;
}

const RING = `<svg viewBox="0 0 440 440" aria-hidden="true"><circle class="dots" cx="220" cy="220" r="214"/><path class="arc" d="M34 128A206 206 0 0 1 96 58M406 312A206 206 0 0 1 344 382"/><path class="arc back" d="M14 220A206 206 0 0 0 24 284"/></svg>`;

function rightNow(ctx: TalkContext, o: BubbleOpts, listen: boolean): SafeHtml {
  const t = talkWords(o.lang);
  const it = ctx.now;
  if (!it) return html``;
  const whole = ownWords(it).length <= STAGE_MAX && (it.asked ? ownWords(it.asked).length : 0) <= STAGE_MAX;
  return html`<div id="stage"${ctx.chosen ? raw(' hidden') : null}><section class="st-now" aria-label="${t.now}">
      <div class="talk item in" data-id="${it.id}" data-whole="${whole ? '1' : '0'}">${it.asked ? bubble(beginning(it.asked), o, 'asked') : null}${raw(
        bubble(beginning(it), o, 'own').toString().replace('<div class="st-m her', `<div${marked(it).toString()} class="st-m her${ownWords(it).length > 160 ? ' much' : ''}`),
      )}</div>
      <div class="ring"><div class="ring-in"><img src="${o.basePath}/avatar?size=large${look(o, '&')}" alt="${it.senderDisplayName}" width="380" height="380" /><span class="raster"></span><span class="scan"><i></i></span></div>${raw(RING)}</div>
      ${listen
        ? html`<div class="air" id="air" data-now="${new Date().toISOString()}" data-silence="${o.basePath}/silence.wav" hidden><img alt="" width="66" height="90" /><p><span class="say"></span><b></b></p>${equaliser(14)}<button type="button" class="play-too"></button></div>`
        : null}
    </section></div>`;
}

/* ── the days and the bar ─────────────────────────────────────────────────── */

function dayBars(ctx: RenderContext, talk: TalkContext): SafeHtml {
  const t = talkWords(ctx.lang);
  const max = Math.max(1, ...talk.days.map((d) => d.posts));
  const today = talk.days[talk.days.length - 1]?.day ?? '';
  const f = ctx.filters;
  const chosen = (d: string): boolean => (f.since !== undefined || f.until !== undefined) && (!f.since || d >= f.since) && (!f.until || d <= f.until);
  const any = talk.days.some((d) => chosen(d.day));
  const extra = `${talk.view === 'frame' ? '&view=frame' : ''}${talk.preview ? '&look=new' : ''}${ctx.lang === 'de' ? '&lang=de' : ''}`;
  // A height is a rule and not an attribute: the page's policy allows no style attribute.
  const rules = talk.days.map((d, i) => `#bars a:nth-child(${String(i + 1)}) i{height:${d.posts === 0 ? '3px' : `${((8 + (76 * d.posts) / max) / 1.28).toFixed(1)}%`}}`).join('');
  return html`<div class="days"><style nonce="${ctx.nonce}">${raw(rules)}</style>
    <div id="bars" class="${any ? 'pick' : ''}" role="group" aria-label="${t.perDay}" data-today="${today}">${talk.days.map(
      (d) => html`<a href="${ctx.basePath}?since=${d.day}&until=${d.day}${extra}" rel="nofollow" data-day="${d.day}" data-n="${d.posts}"${chosen(d.day) ? raw(' aria-current="date"') : null} aria-label="${d.day === today ? t.today : dayName(d.day, ctx.lang, today)}, ${t.posts(d.posts)}"><i></i></a>`,
    )}<div class="tip" aria-hidden="true"></div></div>
    <div class="under"><span class="sl" id="hint" role="status"><b>${t.hint}</b></span><span class="times"><button type="button" data-time="week">${t.week}</button><button type="button" data-time="pick" aria-expanded="false">${t.pick}</button></span><button type="button" id="alld">${t.allDays}</button></div>
    <form class="dates" hidden novalidate><label>${t.from}<input type="text" name="from" inputmode="numeric" placeholder="${t.format}" autocomplete="off" maxlength="10" /></label><label>${t.to}<input type="text" name="to" inputmode="numeric" placeholder="${t.format}" autocomplete="off" maxlength="10" /></label><button type="submit">${t.apply}</button><p role="alert"></p></form>
  </div>`;
}

function bar(ctx: RenderContext): SafeHtml {
  const t = talkWords(ctx.lang);
  const ef = ctx.enabledFilters;
  const box = (id: string, label: string, first: string, menu: SafeHtml): SafeHtml =>
    html`<div class="dd" id="${id}"><button type="button" class="box" aria-expanded="false" aria-label="${label}: ${first}" data-label="${label}"><span class="sl"><b>${first}</b></span><span class="ch">${raw(ICONS.down)}</span></button><div class="menu" ${raw(id === 'grp' || id === 'chn' ? '' : 'role="radiogroup"')} aria-label="${label}">${menu}</div></div>`;
  const one = (choices: readonly (readonly [string, string])[]): SafeHtml =>
    html`${choices.map(([v, l], i) => html`<button type="button" class="opt" role="radio" data-o="${v}" aria-checked="${i === 0 ? 'true' : 'false'}"><span>${l}</span></button>`)}`;
  const kinds = [['', t.everything], ...(ctx.kinds ?? []).map((k) => [k, t.only[k as keyof typeof t.only]] as const)] as const;
  const sources = (ctx.sources ?? []).length > 1 ? (ctx.sources ?? []) : [];
  const many = (id: 'grp' | 'chn', all: string): SafeHtml | null => {
    const mine = sources.filter((s) => s.channel === (id === 'chn'));
    if (mine.length === 0) return null;
    return box(
      id,
      id === 'chn' ? t.channels : t.groups,
      all,
      html`<label class="sw all"><span>${all}</span><input type="checkbox" role="switch" checked data-all /></label>${mine.map(
        (s) => html`<label class="sw">${s.picture ? html`<img src="${sourceUrl(ctx.basePath, s.id)}" alt="" width="38" height="38" loading="lazy" />` : html`<span class="ini" aria-hidden="true">${initial(s.name)}</span>`}<span>${s.name}</span><input type="checkbox" role="switch" checked data-k="${s.id}" /></label>`,
      )}`,
    );
  };
  return html`<div class="st-bar" role="group" aria-label="${t.choose}">
    <div class="boxes">${ef.byType ? box('kind', t.kind, t.everything, one(kinds)) : null}${many('grp', t.allGroups)}${many('chn', t.allChannels)}${ctx.sort
      ? box('ord', t.order, t.newest, one([['', t.newest], ['today', t.topToday], ['week', t.topWeek], ['all', t.topAll]]))
      : null}</div>
    ${ef.search ? html`<label class="find">${raw(ICONS.find)}<input class="find-q" type="search" placeholder="${t.search}" aria-label="${t.searchLong}" maxlength="200" /></label>` : null}
    ${ctx.slideshow === undefined ? null : html`<button type="button" class="show-start" data-on="${ctx.slideshow ? '1' : '0'}">${raw(ICONS.play)}<span>${t.slideshow}</span></button>`}
  </div>`;
}

/* ── the page ─────────────────────────────────────────────────────────────── */

const HOUSE = {
  dark: { colorBackground: '#050a12', colorText: '#e6e9ef', colorAccent: '#45bdd1' },
  light: { colorBackground: '#fafbfc', colorText: '#1f2733', colorAccent: '#1a7d5a' },
} as const;

/**
 * The colours. In a frame they are the operator's three. On the stream's own page a colour left
 * at its default gives way to the built-in ones for light and dark, as it does in the rows.
 */
function colours(theme: EmbedSettings['theme'], view: TalkView, shipped: EmbedSettings['theme']): { css: string; switchable: boolean } {
  if (view !== 'page') return { css: `:root{${paletteCss(palette(theme))}}`, switchable: false };
  const of = (mode: 'light' | 'dark'): string =>
    paletteCss(
      palette({
        colorAccent: theme.colorAccent === shipped.colorAccent ? HOUSE[mode].colorAccent : theme.colorAccent,
        colorBackground: theme.colorBackground === shipped.colorBackground ? HOUSE[mode].colorBackground : theme.colorBackground,
        colorText: theme.colorText === shipped.colorText ? HOUSE[mode].colorText : theme.colorText,
      }),
    );
  return {
    css: `:root{${of('light')}}[data-theme="dark"]{${of('dark')}}`,
    switchable: theme.colorBackground === shipped.colorBackground,
  };
}

export function renderTalkPage(ctx: RenderContext, talk: TalkContext, shipped: EmbedSettings['theme']): string {
  const t = talkWords(ctx.lang);
  const theme = ctx.presentation.theme;
  const teaser = talk.view === 'teaser';
  const page = talk.view === 'page';
  const o: BubbleOpts = {
    basePath: ctx.basePath,
    zone: talk.zone,
    showDownload: ctx.showDownload,
    video: ctx.video,
    share: ctx.share,
    attribution: ctx.attribution,
    lang: ctx.lang,
    preview: talk.preview,
    labelled: page,
  };
  const { css, switchable } = colours(theme, talk.view, shipped);
  const listen = !teaser && ctx.listenAlong === true;
  const days = !teaser && ctx.enabledFilters.byTime;
  const size = ctx.size === undefined ? null : sizeLine(ctx.basePath, ctx.lang, ctx.size);
  const mode = theme.mode === 'light' ? 'light' : 'dark';
  const link = (n: number): string => {
    const q = new URLSearchParams();
    const f = ctx.filters;
    for (const [k, v] of [['type', f.type], ['since', f.since], ['until', f.until], ['q', f.q], ['sort', f.rated && `top-${f.rated}`]] as const) if (v) q.set(k, v);
    for (const s of f.from?.src ?? []) q.append('src', s);
    if (n > 1) q.set('page', String(n));
    if (!page) q.set('view', 'frame');
    if (talk.preview) q.set('look', 'new');
    if (ctx.lang === 'de') q.set('lang', 'de');
    return `${ctx.basePath}?${q.toString()}`;
  };
  const pager =
    !teaser && ctx.pageCount > 1
      ? html`<nav class="pager" aria-label="Pagination">${ctx.page > 1 ? html`<a rel="prev" href="${link(ctx.page - 1)}">${t.newer}</a>` : null}${ctx.page < ctx.pageCount ? html`<a rel="next" href="${link(ctx.page + 1)}">${t.older}</a>` : null}</nav>`
      : null;
  const script = (code: string): SafeHtml => html`<script nonce="${ctx.nonce}">${raw(slim(code))};</script>`;
  const cfg = { view: talk.view, lang: ctx.lang === 'de' ? 'de' : 'en', zone: talk.zone, words: TALK_WORDS[ctx.lang === 'de' ? 'de' : 'en'] };

  return html`<!doctype html>
<html lang="${ctx.lang === 'de' ? 'de' : 'en'}" data-theme="${mode}" class="v-${talk.view}${talk.room ? ' room' : ''}${talk.alwaysActs ? ' acts-on' : ''}">
${documentHead(ctx.seo, ctx.nonce, `${FONT_FACE_CSS}\n${css}\n${talkCss(teaser)}`, theme.colorBackground, page && theme.mode === 'auto', '')}
<body>${script(`${MOTION_HEAD}${FILTER_HEAD}`)}
<div class="st" data-seamless><div id="stream-top-mark" aria-hidden="true"></div>
${page
    ? html`<header class="own-head">${switchable ? raw(THEME_TOGGLE) : null}<div class="head"><div class="in"><span class="live"><i aria-hidden="true"></i>${t.live}</span><h1>${ctx.seo.title}</h1><p>${ctx.seo.description}</p>${size}</div>${days ? dayBars(ctx, talk) : null}</div></header>`
    : days || size
      ? html`<div class="head${size && days ? '' : ' single'}">${size ? html`<div class="in">${size}</div>` : null}${days ? dayBars(ctx, talk) : null}</div>`
      : null}
${teaser ? null : bar(ctx)}${teaser ? null : filterBar(ctx, page ? undefined : 'frame')}
${ctx.reported ? html`<p class="report-ok" role="status">${t.reported}</p>` : null}
${teaser ? null : rightNow(talk, o, listen)}
<div id="stream-list" data-limit="${teaser ? TALK_TEASER_SIZE : ''}" data-hash="${ctx.streamHash ?? ''}" data-poll="18000" data-next-cursor="${ctx.nextCursor}" data-has-more="${ctx.hasMore ? '1' : '0'}" data-at-top="${ctx.page === 1 ? '1' : '0'}" data-page-size="${ctx.cursorPageSize}" data-window-cap="${ctx.windowCap}" data-as="${talk.view}">
<div id="stream-top-spacer"></div><div id="stream-top-sentinel" aria-hidden="true"></div>
${ctx.items.length === 0 ? html`<p class="empty">${ctx.total === 0 && talk.chosen ? t.nothing : t.empty}</p>` : null}
<ul class="items">${renderTalkCards(ctx.items, o)}</ul>${teaser ? null : nightTemplates(talk.nights, o)}
${pager}<div id="stream-bottom-sentinel" aria-hidden="true"></div>
<p class="stream-status" role="status" hidden></p><button type="button" class="fresh" hidden></button>
</div>
${teaser ? html`<div class="mini" id="mini" role="group" aria-label="${t.mini}" hidden><div class="mini-in item in"></div></div>` : null}
${listen ? html`<div class="dock" id="dock" hidden><img alt="" width="58" height="78" /><p><span class="say"></span><b></b></p>${equaliser(8)}<button type="button" class="play-too"></button><span class="hush" aria-live="polite"></span></div>` : null}
${page ? html`<footer class="own-foot">${t.consent} <a href="https://github.com/saschadaemgen/CIND3R3LLA" target="_blank" rel="noopener">CIND3R3LLA</a></footer>` : null}
</div>
<script type="application/json" id="talk-cfg" nonce="${ctx.nonce}">${raw(JSON.stringify(cfg).replace(/</g, '\\u003c'))}</script>
${script(SEAMLESS_HEIGHT_SCRIPT)}${page && switchable ? script(THEME_TOGGLE_SCRIPT) : null}${size ? script(SIZE_SCRIPT) : null}
${script(PLAYER_SCRIPT)}${script(TALK_SCRIPT)}
${script(listen ? listeningStream(TALK_STREAM_SCRIPT) : TALK_STREAM_SCRIPT)}${teaser ? script(TEASER_REPORT_SCRIPT) : null}
${script('window.cinderellaTalk.start()')}
${script(`${VIDEO_SCRIPT}${ARRIVE_SCRIPT}`)}${script(`${COPY_SCRIPT}${SHARE_SCRIPT}`)}
</body></html>`.toString();
}
