/**
 * The seamless appearance (CCB-S6-004, D-268): the stream as part of the host page.
 *
 * Used only for a framed (or explicitly asked) view of an instance with the setting on. No
 * title, intro, theme switch or padding; flat rows on the instance's Background colour; the
 * document is as tall as its content and reports that height to the parent. `teaser` is the
 * five newest posts with nothing around them, for a home page.
 *
 * The data is exactly what the ordinary page shows: the same reads, the same group filter,
 * the same consent gate. Only the markup differs.
 */

import { FILTER_HEAD, FILTER_SCRIPT } from './filters.js';
import { sharePanel, SHARE_CSS, SHARE_SCRIPT } from './share-panel.js';
import { ARRIVE_SCRIPT } from './arrive.js';
import { html, raw, type SafeHtml } from '../html.js';
import type { PublicItem } from '../../db/public-archive.js';
import {
  COPY_SCRIPT,
  STREAM_SCRIPT,
  VIDEO_SCRIPT,
  documentHead,
  filterBar,
  fmtTime,
  itemLinks,
  itemMedia,
  listeningStream,
  queryString,
  renderBody,
  reportControl,
  itemReactions,
  shareTitle,
  streamFilters,
  type CardOpts,
  type RenderContext,
} from './render.js';
import { FONT_FACE_CSS } from './fonts.js';
import { CHANNEL_CSS, FOOT_CSS } from './message-text.js';
import { channelMark, groupMark, senderName, SIGN, sourceUrl } from './sources.js';
import { MOTION_CSS, MOTION_HEAD, MOTION_SCRIPT } from './motion.js';
import { SIZE_SCRIPT, sizeLine } from './group-size.js';
import { LISTEN_SCRIPT, PLAYER_SCRIPT, listenBar } from './player.js';

export const TEASER_SIZE = 5;

/** Which of the two seamless forms a request is for. */
export type SeamlessView = 'frame' | 'teaser';

function initial(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? '?';
}

export function renderSeamlessCards(
  items: PublicItem[],
  basePath: string,
  opts: CardOpts,
): SafeHtml {
  return html`${items.map((it) => {
    const sharing = sharePanel(`${basePath}/m/${it.id}`, shareTitle(it), opts.share, opts.lang);
    return html`<li class="item${it.isBot ? ' from-bot' : it.channelPost ? ' from-channel' : ''}" id="msg-${it.id}" data-cursor="${it.cursor}" data-marker="${it.marker}" data-content="${it.contentMarker}">
        ${it.isBot
          ? html`<img class="ava" src="${basePath}/avatar" alt="" width="48" height="48" />`
          : it.picture
            ? html`<img class="ava" src="${basePath}/picture/${it.picture}" alt="" width="48" height="48" />`
          : it.look?.picture && it.channel
            ? html`<img class="ava" src="${sourceUrl(basePath, it.channel.publicId)}" alt="" width="48" height="48" />`
            : html`<span class="ava ava-ini" aria-hidden="true"><b>${initial(it.senderDisplayName)}</b></span>`}
        <div class="main">
          <div class="meta">
            <strong class="who">${senderName(it, opts.lang)}</strong>
            ${it.channelPost ? channelMark(opts.lang) : groupMark(it, opts.lang)}
            <time datetime="${it.sentAt}">${fmtTime(it.sentAt)}</time>
          </div>
          ${it.replyToId === null
            ? null
            : html`<a class="reply-to" href="#msg-${it.replyToId}"
                >${it.replyTo
                  ? `↩ ${it.replyTo.name}: ${it.replyTo.text}`
                  : '↩ in reply'}</a
              >`}
          ${renderBody(it)}
          ${itemMedia(it, `${basePath}/media/${it.id}`, opts.showDownload, opts.video)}
          ${itemLinks(it, opts.video)} ${sharing.inline} ${itemReactions(it, opts.lang)}
        </div>
        <div class="acts">${sharing.action} ${reportControl(it, basePath)}</div>
      </li>`;
  })}`;
}

/** Relative luminance, to tell the browser which native controls suit the background. */
function isDark(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255) < 128;
}

function seamlessCss(t: RenderContext['presentation']['theme']): string {
  const bg = t.colorBackground;
  const fg = t.colorText;
  return `
${FONT_FACE_CSS}
:root{color-scheme:${isDark(bg) ? 'dark' : 'light'};--bg:${bg};--fg:${fg};--accent:${t.colorAccent};--accent-bright:${t.colorAccent};
--muted:color-mix(in srgb,${fg} 66%,${bg});--hair:color-mix(in srgb,${fg} 10%,transparent);--line:color-mix(in srgb,${fg} 25%,transparent);
--border:color-mix(in srgb,${fg} 25%,transparent);--bg-dark:color-mix(in srgb,${fg} 10%,${bg});--bg-card:${bg};--radius-sm:8px;--tr:.15s}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg)}
html.embedded{overflow:hidden}
body{color:var(--fg);font:400 18px/1.45 'Source Sans 3','Segoe UI',system-ui,sans-serif;display:flow-root}
a{color:var(--accent)}
form.filters{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0;padding:0 0 26px}
form.filters input,form.filters select{min-width:0;min-height:48px;padding:0 14px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--fg);font:400 17px 'Source Sans 3','Segoe UI',system-ui,sans-serif}
form.filters select option{background:var(--bg);color:var(--fg)}
form.filters input[type=search]{flex:3 1 240px}
form.filters select{flex:1 1 140px}
form.filters label.date{flex:1 1 170px;min-width:0;display:flex;align-items:center;gap:8px;color:var(--muted);font-size:16px}
form.filters label.date input{flex:1;width:100%}
form.filters button,.pager a,.stream-status button{min-height:48px;padding:0 26px;border:0;border-radius:8px;box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--fg) 50%,transparent);background:transparent;color:var(--fg);font:700 17px 'Source Sans 3','Segoe UI',system-ui,sans-serif;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
form.filters a.reset{color:var(--muted);font-size:15px;min-height:44px;display:inline-flex;align-items:center}
.items{list-style:none;margin:0;padding:0}
.item{position:relative;display:grid;grid-template-columns:48px minmax(0,1fr) auto;column-gap:16px;align-items:start;padding:20px 0;border-top:1px solid var(--hair);overflow-wrap:anywhere}
.ava{width:48px;height:48px;border-radius:50%;object-fit:cover;display:flex;align-items:center;justify-content:center;background:var(--bg-dark);color:var(--fg);font-weight:700}
.from-bot img.ava{border:2px solid var(--accent)}
.item:not(.from-channel) .ava-ini{background:#0b0d18;border:2px solid var(--accent);color:#fff;font-size:22px;font-weight:800;line-height:1}
.ava-ini b{display:block;font:inherit;transform:translateY(.018em)}@supports (text-box:trim-both cap alphabetic){.ava-ini b{text-box:trim-both cap alphabetic;transform:none}}
.from-channel .ava{border-radius:12px}
.from-channel img.ava{${SIGN}}
.main{min-width:0}
.meta{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 12px}
.who{color:var(--fg);font-weight:700}
.from-bot .who{color:var(--accent)}
time{font-family:'JetBrains Mono',ui-monospace,Consolas,monospace;font-size:13px;color:var(--muted)}
.reply-to{display:block;max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:15px;color:var(--muted);text-decoration:none}
.body{white-space:pre-wrap;margin:2px 0 0}
${FOOT_CSS}
${CHANNEL_CSS}
.body .secret{background:var(--fg);color:transparent;border-radius:3px}
.body .secret:hover,.body .secret:focus{background:transparent;color:inherit}
.body code{font-family:'JetBrains Mono',ui-monospace,Consolas,monospace;font-size:.85em}
.item img.media{display:block;max-width:min(100%,640px);height:auto;border-radius:8px;margin-top:8px}
.item video.media{display:block;width:100%;max-width:640px;margin-top:8px;border-radius:8px;background:#000}
.item .dl-btn,.item .filelink{display:inline-flex;align-items:center;gap:6px;min-height:44px;color:var(--accent);text-decoration:none;font-size:16px}
.item .dl-btn svg{width:16px;height:16px}
.item .cleaned-note{display:block;font-size:13px;color:var(--muted)}
.item .video-card{margin-top:8px;max-width:640px}
.item .video-play{position:relative;display:block;width:100%;padding:0;border:0;border-radius:8px;overflow:hidden;background:#000;cursor:pointer;aspect-ratio:16/9}
.item .video-still{display:block;border-radius:8px;overflow:hidden;background:#000;aspect-ratio:16/9}
.item .video-thumb,.item .video-thumb-placeholder{display:block;width:100%;height:100%;object-fit:cover}
.item .video-play-icon{position:absolute;top:50%;left:50%;width:64px;height:64px;transform:translate(-50%,-50%);border-radius:50%;background:rgba(0,0,0,.55);border:2px solid #fff}
.item .video-play-icon::after{content:"";position:absolute;top:50%;left:54%;transform:translate(-50%,-50%);border-style:solid;border-width:12px 0 12px 20px;border-color:transparent transparent transparent #fff}
.item .video-frame{display:block;width:100%;aspect-ratio:16/9;border:0;border-radius:8px;background:#000}
.item .video-meta{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:6px;font-size:15px}
.item .video-notice{color:var(--muted)}
.item .video-open{margin-left:auto;text-decoration:none}
.item .links{margin:8px 0 0;padding:0;list-style:none}
.item details.report{margin:-8px 0 0}
.item details.report>summary{list-style:none;cursor:pointer;min-height:44px;min-width:44px;display:flex;align-items:center;justify-content:flex-end;padding:0 4px;color:var(--muted);font-size:15px}
.item details.report>summary::-webkit-details-marker{display:none}
.item details.report[open]{grid-column:1/-1;margin:8px 0 0}
.item details.report[open]>summary{justify-content:flex-start}
.item details.report form{display:flex;flex-direction:column;gap:8px;max-width:360px}
.item details.report .rlabel{display:flex;flex-direction:column;gap:4px;font-size:15px;color:var(--muted)}
.item details.report select,.item details.report textarea{padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font:inherit;font-size:16px}
.item details.report button{align-self:flex-start;min-height:44px;padding:0 20px;border:0;border-radius:8px;box-shadow:inset 0 0 0 2px var(--line);background:transparent;color:var(--fg);font:inherit;cursor:pointer}
.report-ok{margin:0 0 16px;padding:10px 12px;border:1px solid var(--line);border-radius:8px}
.pager,.stream-status{display:flex;justify-content:flex-start;gap:12px 24px;align-items:center;margin:0;padding-top:26px;border-top:1px solid var(--hair);color:var(--muted);font-size:15px}
.stream-status button{min-height:52px;padding:0 30px;font-size:18px}
.stream-status[hidden]{display:none}
.empty{color:var(--muted);padding:20px 0;margin:0}
.skeleton-card{display:none}
@media (max-width:520px){.item{grid-template-columns:40px minmax(0,1fr) auto;column-gap:12px}.ava{width:40px;height:40px}form.filters input[type=search],form.filters select{flex:1 1 100%}form.filters label.date{flex:1 1 150px}form.filters label.date input{padding:0 8px}form.filters button{flex:1 1 100%;justify-content:center}}
${MOTION_CSS}
${SHARE_CSS}
.item details.report{margin:0}
.item details.report[open]{order:3;flex-basis:100%}
`.trim();
}

/** Replaces one fragment of the shared stream client, and refuses to do it quietly. */
function patch(source: string, find: string, replace: string): string {
  if (source.split(find).length !== 2) {
    throw new Error(`seamless: the stream client no longer contains "${find.slice(0, 60)}".`);
  }
  return source.replace(find, () => replace);
}

/**
 * The shared stream client as the seamless view runs it: its requests say which view this
 * is, its height is the content's (which can shrink), it loads older posts when the motion
 * layer asks (`window.cinderellaPager`), and a live post waits while the reader is further
 * down, with its cards handed to "Listen along" meanwhile.
 *
 * The document stays bounded by the client's window (200 entries, the rest a blank spacer).
 * The host scrolls, so it can jump: back at the start the newest posts are fetched afresh, and
 * anywhere in the spacer the entries above are restored chunk by chunk.
 */
export const SEAMLESS_STREAM_SCRIPT: string = [
  [
    'var qs=location.search;',
    "var qs=location.search;if(!/[?&]view=/.test(qs))qs+=(qs?'&':'?')+'view=frame';",
  ],
  [
    'parent.postMessage({cinderellaEmbedHeight:document.documentElement.scrollHeight}',
    'parent.postMessage({cinderellaEmbedHeight:Math.ceil(document.body.getBoundingClientRect().height)}',
  ],
  ["base+'/card/'+encodeURIComponent(it.id)", "base+'/card/'+encodeURIComponent(it.id)+'?view=frame'"],
  [
    'if(hasMoreOlder)io.observe(botSent);\n  io.observe(topSent);',
    'manual=true;if(!LIMIT)window.cinderellaPager={more:function(){return hasMoreOlder&&!!nextCursor;},load:function(){loadOlder(false);}};\n  io.observe(topSent);',
  ],
  // The motion layer paces the loading; the client's own scroll heuristics stay off.
  ['function exitManual(){if(!manual)return;', 'function exitManual(){return;'],
  [
    'if(Date.now()-lastLoad<MIN_INTERVAL)return;\n    busy=true;lastLoad=Date.now();if(!manual)showSkeleton();',
    "if(Date.now()-lastLoad<MIN_INTERVAL){setTimeout(function(){loadOlder(false);},MIN_INTERVAL);return;}\n    busy=true;lastLoad=Date.now();",
  ],
  [
    'if(auto){autoBurst++;if(autoBurst>=MAX_BURST)enterManual();}else{autoBurst=0;}',
    "document.dispatchEvent(new CustomEvent('cinderella:page'));",
  ],
  [
    'if(atTop()&&s.hasNewer&&loaded.length)doPrepend(loaded[0].cursor,false);',
    'if(atTop()&&s.hasNewer&&loaded.length){if(window.cinderellaHold&&window.cinderellaHold())peek();else doPrepend(loaded[0].cursor,false);}',
  ],
  [
    'function tick(){',
    "window.cinderellaToStart=function(){if(!hasWindowedNewer)return;if(busy){setTimeout(window.cinderellaToStart,300);return;}busy=true;get(fwd('/page','dir=older')).then(function(r){return r.ok?r.json():null;}).then(function(d){busy=false;if(!d)return;loaded.forEach(function(it){if(it.el.parentNode)it.el.parentNode.removeChild(it.el);});loaded=[];idset={};spacer.style.height='0';hasWindowedNewer=false;Array.prototype.forEach.call(parseCards(d.html),function(li){var id=li.id.replace('msg-','');ul.appendChild(li);loaded.push({id:id,cursor:li.getAttribute('data-cursor'),marker:li.getAttribute('data-marker'),el:li});idset[id]=1;});nextCursor=d.nextCursor||'';hasMoreOlder=!!d.hasMore;postHeight();}).catch(function(){busy=false;});};\n  window.cinderellaRelease=function(){if(loaded.length)doPrepend(loaded[0].cursor,false);};\n  function peek(){get(fwd('/page','dir=newer&cursor='+encodeURIComponent(loaded[0].cursor))).then(function(r){return r.ok?r.json():null;}).then(function(d){if(d)document.dispatchEvent(new CustomEvent('cinderella:arrived',{detail:Array.prototype.slice.call(parseCards(d.html))}));}).catch(function(){});}\n  function tick(){",
  ],
  ['lastHash=s.hash;reconcile(s);', "lastHash=s.hash;reconcile(s);document.dispatchEvent(new CustomEvent('cinderella:changed'));"],
  [
    'else if(e.target===topSent){',
    'else if(e.target===topSent||e.target===spacer){',
  ],
  ['io.observe(topSent);', 'io.observe(topSent);io.observe(spacer);'],
  // An observer reports a change only, so it is asked again while there is more to restore.
  [
    'trimBottom();capNewest();postHeight();\n    }).catch(function(){busy=false;onError(null);});',
    'trimBottom();capNewest();postHeight();\n      if(restore&&hasWindowedNewer)setTimeout(function(){io.unobserve(topSent);io.observe(topSent);io.unobserve(spacer);io.observe(spacer);},MIN_INTERVAL+50);\n    }).catch(function(){busy=false;onError(null);});',
  ],
].reduce((script, [find, replace]) => patch(script, find as string, replace as string), STREAM_SCRIPT);

/**
 * Tells the parent how tall the content is, after everything that can change it.
 *
 * The body's own height, not the document's scroll height: that is never smaller than the
 * frame, so a filter that shortens the stream would leave the frame tall. A host that does
 * not follow the message keeps a scrollbar, so nothing is ever unreachable.
 */
export const SEAMLESS_HEIGHT_SCRIPT = `(function(){var de=document.documentElement;function size(){return Math.ceil(document.body.getBoundingClientRect().height);}var last=-1;function h(){var v=size();if(v!==last){last=v;try{parent.postMessage({cinderellaEmbedHeight:v},'*')}catch(e){}}if(de.style.overflowY==='auto'&&window.innerHeight+4>=v)de.style.overflowY='';}addEventListener('load',h);addEventListener('resize',h);document.addEventListener('load',h,true);document.addEventListener('loadedmetadata',h,true);document.addEventListener('toggle',h,true);document.addEventListener('fullscreenchange',h);if(document.fonts){if(document.fonts.ready)document.fonts.ready.then(h);if(document.fonts.addEventListener)document.fonts.addEventListener('loadingdone',h);}if(window.ResizeObserver){new ResizeObserver(h).observe(document.body)}h();if(de.classList.contains('embedded')){setTimeout(function(){if(size()>window.innerHeight+4)de.style.overflowY='auto';},2500);}})();`;

/** A report from the teaser comes back to the teaser, not to the whole stream. */
export const TEASER_REPORT_SCRIPT = `document.addEventListener('submit',function(e){var i=document.createElement('input');i.type='hidden';i.name='view';i.value='teaser';e.target.appendChild(i);},true);`;

export function renderSeamlessPage(ctx: RenderContext, view: SeamlessView): string {
  const theme = ctx.presentation.theme;
  const teaser = view === 'teaser';
  const cards = renderSeamlessCards(ctx.items, ctx.basePath, {
    showDownload: ctx.showDownload,
    video: ctx.video,
    share: ctx.share,
    attribution: ctx.attribution,
    lang: ctx.lang,
  });
  const items =
    ctx.items.length > 0
      ? html`<ul class="items">
          ${cards}
        </ul>`
      : html`<p class="empty">Nothing has been published here yet.</p>
          <ul class="items"></ul>`;

  // Without script this is the way to older posts; the client hides it and shows a button.
  const pageLink = (page: number, rel: string, label: string): SafeHtml =>
    html`<a
      rel="${rel}"
      href="${ctx.basePath}${queryString(ctx.filters, { page })}${queryString(ctx.filters, { page }) ? '&' : '?'}view=frame"
      >${label}</a
    >`;
  const pager =
    !teaser && ctx.pageCount > 1
      ? html`<nav class="pager" aria-label="Pagination">
          ${ctx.page > 1 ? pageLink(ctx.page - 1, 'prev', 'Newer posts') : null}
          ${ctx.page < ctx.pageCount ? pageLink(ctx.page + 1, 'next', 'Older posts') : null}
        </nav>`
      : null;

  // Both views are one stream; the teaser keeps the newest few and has no way to older posts.
  const stream = html`<div
        id="stream-list"
        data-limit="${teaser ? TEASER_SIZE : ''}"
        data-hash="${ctx.streamHash ?? ''}"
        data-poll="18000"
        data-next-cursor="${ctx.nextCursor}"
        data-has-more="${ctx.hasMore ? '1' : '0'}"
        data-at-top="${ctx.page === 1 ? '1' : '0'}"
        data-page-size="${ctx.cursorPageSize}"
        data-window-cap="${ctx.windowCap}"
      >
        <div id="stream-top-spacer"></div>
        <div id="stream-top-sentinel" aria-hidden="true"></div>
        ${items} ${pager}
        <div id="stream-bottom-sentinel" aria-hidden="true"></div>
        <p class="stream-status" role="status" hidden></p>
        <button type="button" class="fresh" hidden></button>
      </div>`;

  const mode = theme.mode === 'light' ? 'light' : 'dark';
  return html`<!doctype html>
    <html lang="en" data-theme="${mode}">
      ${documentHead(ctx.seo, ctx.nonce, seamlessCss(theme), theme.colorBackground, false)}
      <body>
        <script nonce="${ctx.nonce}">
          ${raw(MOTION_HEAD)};
        </script>
        <div id="stream-top-mark" aria-hidden="true" data-seamless></div>
        ${ctx.size === undefined ? null : sizeLine(ctx.basePath, ctx.lang, ctx.size)}
        ${!teaser && ctx.listenAlong ? listenBar(ctx.basePath, new Date().toISOString()) : null}
        <script nonce="${ctx.nonce}">
          ${raw(FILTER_HEAD)}
        </script>
        ${teaser ? null : streamFilters(ctx)} ${teaser ? null : filterBar(ctx, 'frame')}
        ${ctx.reported
          ? html`<p class="report-ok">Thank you, your report was received and will be reviewed.</p>`
          : null}
        ${stream}
        <script nonce="${ctx.nonce}">
          ${raw(SEAMLESS_HEIGHT_SCRIPT)};
        </script>
        ${ctx.size === undefined
          ? null
          : html`<script nonce="${ctx.nonce}">
              ${raw(SIZE_SCRIPT)};
            </script>`}
        <script nonce="${ctx.nonce}">
          ${raw(PLAYER_SCRIPT)};
        </script>
        ${!teaser && ctx.listenAlong
          ? html`<script nonce="${ctx.nonce}">
              ${raw(LISTEN_SCRIPT)};
            </script>`
          : null}
        <script nonce="${ctx.nonce}">
          ${raw(ctx.listenAlong ? listeningStream(SEAMLESS_STREAM_SCRIPT) : SEAMLESS_STREAM_SCRIPT)};
        </script>
        ${teaser
          ? html`<script nonce="${ctx.nonce}">
              ${raw(TEASER_REPORT_SCRIPT)};
            </script>`
          : null}
        <script nonce="${ctx.nonce}">
          ${raw(MOTION_SCRIPT)};
        </script>
        <script nonce="${ctx.nonce}">
          ${raw(VIDEO_SCRIPT)};
          ${raw(ARRIVE_SCRIPT)};
        </script>
        <script nonce="${ctx.nonce}">
          ${raw(COPY_SCRIPT)};
          ${raw(SHARE_SCRIPT)};
        </script>
        ${teaser
          ? null
          : html`<script nonce="${ctx.nonce}">
              ${raw(FILTER_SCRIPT)};
            </script>`}
      </body>
    </html>`.toString();
}
