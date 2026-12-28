/**
 * The size of the stream's group, above the stream (CCB-S6-032, D-297): numbers and words. The
 * page asks again while it is looked at; a number that changes rolls to the new one.
 */

import { html, type SafeHtml } from '../html.js';
import type { ShownSize } from '../../capture/group-size.js';

const WORDS = {
  en: { members: 'members', administrators: 'administrators', moderators: 'moderators', bot: 'bot', bots: 'bots' },
  de: { members: 'Mitglieder', administrators: 'Administratoren', moderators: 'Moderatoren', bot: 'Bot', bots: 'Bots' },
} as const;

/**
 * Always there when the instance shows it, and empty while there is nothing to say. The number of
 * bots stands last and only in the conversation look (`bots`), which leaves the rows as they are.
 */
export function sizeLine(basePath: string, lang: string | undefined, size: ShownSize | null, bots = false): SafeHtml {
  const t = WORDS[lang === 'de' ? 'de' : 'en'];
  return html`<p class="size" data-src="${basePath}/members">${(['members', 'administrators', 'moderators'] as const).map((k) => {
    const n = size?.[k];
    return html`<span class="fact" data-k="${k}"${n === undefined ? html` hidden` : null}><b>${n === undefined ? '' : String(n)}</b> ${t[k]}</span>`;
  })}${bots
    ? html`<span class="fact" data-k="bots" data-one="${t.bot}" data-many="${t.bots}"${size?.bots === undefined ? html` hidden` : null}><b>${size?.bots === undefined ? '' : String(size.bots)}</b> <span class="w">${size?.bots === 1 ? t.bot : t.bots}</span></span>`
    : null}</p>`;
}

export const SIZE_CSS = `.size{display:flex;flex-wrap:wrap;gap:4px 18px;margin:0;padding:0;color:var(--muted);font-size:15px;line-height:24px}
.size:has(.fact:not([hidden])){padding-bottom:14px}
.size .fact{white-space:nowrap}
.size .fact[hidden]{display:none}
.size b{display:inline-grid;overflow:clip;vertical-align:bottom;color:var(--fg);font:700 15px/24px 'JetBrains Mono',ui-monospace,monospace}
.size b i{grid-area:1/1;font-style:normal}`;

export const SIZE_SCRIPT = `(function(){
var el=document.querySelector('.size');if(!el||!window.fetch)return;
var EASE={duration:560,easing:'cubic-bezier(.32,.72,0,1)'};
function still(){return !el.animate||!window.matchMedia||matchMedia('(prefers-reduced-motion: reduce)').matches;}
function digits(t,hide){var i=document.createElement('i');i.textContent=t;if(hide)i.setAttribute('aria-hidden','true');return i;}
// The old number leaves the way the new one comes: up when it grew, down when it shrank.
function roll(b,to){
  var from=b.textContent;if(from===String(to))return;
  if(still()||!from){b.textContent=to;return;}
  var w0=b.offsetWidth,up=to>+from?1:-1;b.textContent='';var a=digits(from,true),z=digits(to);b.appendChild(z);var w1=b.offsetWidth;b.appendChild(a);
  a.animate([{transform:'none',opacity:1},{transform:'translateY('+(-100*up)+'%)',opacity:0}],EASE);
  z.animate([{transform:'translateY('+(100*up)+'%)',opacity:0},{transform:'none',opacity:1}],EASE);
  b.animate([{width:w0+'px'},{width:w1+'px'}],EASE).onfinish=function(){if(z.parentNode===b)b.textContent=to;};
}
function fact(f,n){
  var b=f.querySelector('b'),w=f.querySelector('.w');
  if(w&&n!==undefined)w.textContent=f.getAttribute(n===1?'data-one':'data-many');
  if(n===undefined){if(f.hidden)return;if(still()){f.hidden=true;b.textContent='';return;}
    f.animate([{opacity:1},{opacity:0}],EASE).onfinish=function(){f.hidden=true;b.textContent='';};return;}
  if(f.hidden){b.textContent=n;f.hidden=false;if(!still())f.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],EASE);return;}
  roll(b,n);
}
// The line itself comes and goes as a whole, and what stands below glides with it.
function show(d){
  function box(){var c=getComputedStyle(el);return {height:c.height,paddingBottom:c.paddingBottom};}
  var h=el.offsetHeight,left=d?1:0,full=box(),none={height:'0px',paddingBottom:'0px'};
  Array.prototype.forEach.call(el.querySelectorAll('.fact'),function(f){var n=d&&d[f.getAttribute('data-k')];fact(f,typeof n==='number'?n:undefined);});
  if(still()||!!h===!!left)return;
  if(left)full=box();el.style.overflow='clip';el.animate(left?[none,full]:[full,none],EASE).onfinish=function(){el.style.overflow='';};
}
var timer=null,asking=false;
// What the server does not know right now (503) or a lost connection changes nothing here.
function ask(){
  if(asking||document.hidden)return;asking=true;
  fetch(el.getAttribute('data-src'),{credentials:'omit',headers:{accept:'application/json'}}).then(function(r){
    if(r.status===404){show(null);clearInterval(timer);timer=null;return null;}
    return r.ok?r.json():null;
  }).then(function(d){asking=false;if(d&&'size' in d)show(d.size);},function(){asking=false;});
}
timer=setInterval(ask,20000);
document.addEventListener('visibilitychange',function(){if(timer)ask();});
if(!el.querySelector('.fact:not([hidden])'))ask();
})();`;
