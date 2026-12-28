/**
 * "Share" at a post in the seamless stream (CCB-S6-010, D-275).
 *
 * A `<details>` next to "Report": it works without scripts, and its panel sits in the post's
 * own flow, so the host's height follows and nothing is clipped. Every network is a plain link
 * to that network's own share page, carrying the post's address and title and nothing else.
 * No network is contacted until a visitor presses its button.
 */

import { html, type SafeHtml } from '../html.js';
import { SHARE_ICONS, SHARE_LABELS, shareUrl } from '../share.js';

const WORDS = {
  en: { share: 'Share', title: 'Share this post', close: 'Close', copy: 'Copy link', copied: 'Copied' },
  de: { share: 'Teilen', title: 'Diesen Beitrag teilen', close: 'Schließen', copy: 'Link kopieren', copied: 'Kopiert' },
} as const;

export function sharePanel(
  permalink: string,
  title: string,
  share: { enabled: boolean; alwaysVisible: boolean; networks: readonly string[] },
  lang: string | undefined,
  /** Drawn in the place of the word, which then stays as the button's name. */
  icon?: SafeHtml,
): { action: SafeHtml; inline: SafeHtml } {
  const none = html``;
  if (!share.enabled) return { action: none, inline: none };
  const t = WORDS[lang === 'de' ? 'de' : 'en'];
  const networks = share.networks
    .filter((net) => net in SHARE_ICONS)
    .map((net) => {
      const label = SHARE_LABELS[net as keyof typeof SHARE_LABELS] ?? net;
      return html`<a class="net" href="${shareUrl(net, permalink, title)}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`;
    });
  const copy = html`<button type="button" class="share-copy" data-url="${permalink}"><span class="do">${t.copy}</span><span class="done">${t.copied}</span></button>`;
  if (share.alwaysVisible) {
    return { action: none, inline: html`<div class="share-row" role="group" aria-label="${t.title}">${networks}${copy}</div>` };
  }
  return {
    action: html`<details class="share">
      ${icon ? html`<summary aria-label="${t.share}" title="${t.share}">${icon}</summary>` : html`<summary>${t.share}</summary>`}
      <div class="share-panel" role="dialog" aria-label="${t.title}">
        <div class="share-head"><strong>${t.title}</strong><button type="button" class="share-close" aria-label="${t.close}">×</button></div>
        <div class="share-nets">${networks}</div>
        <div class="share-address"><span>${permalink.replace(/^https?:\/\//, '')}</span>${copy}</div>
      </div>
    </details>`,
    inline: none,
  };
}

export const SHARE_CSS = `.acts{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:flex-start;column-gap:14px;margin-top:-8px}
.item:has(.acts details[open]){grid-template-columns:48px minmax(0,1fr)}
.item .acts:has(details[open]){grid-column:2/-1;margin-top:8px}
.item details.share>summary{list-style:none;cursor:pointer;min-height:44px;display:flex;align-items:center;padding:0 4px;color:var(--muted);font-size:15px}
.item details.share>summary::-webkit-details-marker{display:none}
.acts{position:relative;min-width:0}
.item details.share[open]{flex-basis:100%;min-width:0;display:block}
.item details.share[open]>summary{justify-content:flex-end}
/* "Report" keeps its place beside "Share" while the panel is open below. */
.item .acts:has(details.share[open]) details.report:not([open]){position:absolute;top:0;right:0}
.item details.share[open]>summary{margin-right:64px}
.item .share-panel{min-width:0;max-width:420px;margin-left:auto;box-sizing:border-box;display:flex;flex-direction:column;gap:14px;padding:20px;border:1px solid var(--border);border-radius:3px;background:var(--bg-dark);text-align:left}
.share-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.item .share-close{width:44px;height:44px;margin:-10px -12px -10px 0;border:0;background:transparent;color:var(--muted);font:400 24px 'Source Sans 3',system-ui,sans-serif;cursor:pointer}
.share-nets,.share-row{display:flex;flex-wrap:wrap;gap:8px}
.share-row{margin-top:10px}
.item .net,.item .share-row .share-copy{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid var(--border);border-radius:3px;background:transparent;color:var(--fg);font:600 16px 'Source Sans 3',system-ui,sans-serif;text-decoration:none;white-space:nowrap;cursor:pointer}
.share-address{display:flex;align-items:stretch;border:1px solid var(--border);border-radius:3px;overflow:hidden}
.share-address>span{flex:1;min-width:0;padding:11px 12px;font:400 14px 'JetBrains Mono',ui-monospace,monospace;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.item .share-address .share-copy{min-height:44px;border:0;padding:0 16px;background:var(--accent);color:#14020c;font:700 15px 'Source Sans 3',system-ui,sans-serif;cursor:pointer;white-space:nowrap}
.share-copy .done,.share-copy.copied .do{display:none}
.share-copy.copied .done{display:inline}
@media (max-width:520px){.acts{grid-column:2/-1;margin-top:4px}.item:has(.acts details[open]){grid-template-columns:40px minmax(0,1fr)}}`;

export const SHARE_SCRIPT = `(function(){
function open(){return document.querySelector('details.share[open]');}
function shut(d,focus){d.open=false;if(focus)d.querySelector('summary').focus();}
document.addEventListener('toggle',function(e){
  var d=e.target;if(!d.classList||!d.classList.contains('share')||!d.open)return;
  Array.prototype.forEach.call(document.querySelectorAll('details.share[open]'),function(o){if(o!==d)o.open=false;});
  var close=d.querySelector('.share-close');if(close)close.focus();
},true);
document.addEventListener('click',function(e){
  var d=open();if(!d)return;
  if(e.target.closest&&e.target.closest('.share-close'))return shut(d,true);
  if(!d.contains(e.target))shut(d,false);
});
document.addEventListener('keydown',function(e){var d=open();if(d&&e.key==='Escape')shut(d,true);});
})();`;
