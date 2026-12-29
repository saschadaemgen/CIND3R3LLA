/**
 * Media that is still on its way (CCB-S6-009, D-274).
 *
 * A post is public the moment its message arrives, and the file follows. Its box has the final
 * shape from the start; this script asks for the card again until the file is there, then fades
 * it into the same box. Nothing changes size. After the time in `data-until` the box says the
 * file did not arrive.
 */

import { GIF_CSS, GIF_SCRIPT } from './gifs.js';
import { OPENER_CSS, OPENER_SCRIPT } from './full-view-client.js';

/** Minutes after which a file that has not completed counts as not arrived. */
export const ARRIVAL_LIMIT_MINUTES = 10;

export const ARRIVAL_WORDS = {
  en: {
    image: ['Picture is arriving', 'This picture did not arrive'],
    video: ['Video is arriving', 'This video did not arrive'],
    voice: ['Voice message is arriving', 'This voice message did not arrive'],
    file: ['File is arriving', 'This file did not arrive'],
  },
  de: {
    image: ['Bild kommt gerade an', 'Dieses Bild ist nicht angekommen'],
    video: ['Video kommt gerade an', 'Dieses Video ist nicht angekommen'],
    voice: ['Sprachnachricht kommt gerade an', 'Diese Sprachnachricht ist nicht angekommen'],
    file: ['Datei kommt gerade an', 'Diese Datei ist nicht angekommen'],
  },
} as const;

const BOX_CSS = `.item .mbox{position:relative;width:fit-content;max-width:100%;margin-top:8px;overflow:hidden;border-radius:8px;background:var(--bg-dark)}
.item .mbox>.sizer{display:block;width:auto;height:auto;max-width:100%}
.item .mbox.tall>.sizer{max-height:560px}
.item .mbox .fill,.item .mbox .soft{position:absolute;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;border:0;border-radius:0;aspect-ratio:auto;object-fit:cover;background:transparent}
.item .mbox a.fill{display:block}
.item .mbox a.fill img{display:block;width:100%;height:100%;max-width:none;margin:0;object-fit:cover}
.item .mbox video:fullscreen{object-fit:contain}
.item .mbox .soft{filter:blur(10px);transform:scale(1.08)}
.item .mbox[data-state=ready] .soft.under{filter:none;transform:none}
.item .mbox.voice,.item .mbox.file{width:420px;background:transparent}
.item .mbox.voice{height:88px}
.item .mbox.file{height:44px}
.item .mbox.voice audio.media,.item .mbox.voice .plr{margin-top:0;max-width:100%}
.item .mbox .bar{position:absolute;left:16px;right:16px;bottom:38px;height:2px;overflow:hidden;background:var(--border)}
.item .mbox .bar::after{content:"";display:block;width:25%;height:100%;background:var(--accent)}
.item .mbox .note{position:absolute;left:16px;right:16px;bottom:10px;margin:0;font-size:14px;line-height:20px;color:var(--fg);text-shadow:0 0 6px var(--bg-dark),0 0 3px var(--bg-dark)}
.item .mbox.voice .bar{left:0;bottom:34px}
.item .mbox.file .bar{left:0;bottom:24px}
.item .mbox.voice .note,.item .mbox.file .note{left:0;bottom:2px;text-shadow:none}
.item .mbox .fade{opacity:0;transition:opacity .3s ease-out}
.item .mbox .fade.shown{opacity:1}
.item .dl-btn.reserve{visibility:hidden}
@media (prefers-reduced-motion:no-preference){.item .mbox .bar::after{animation:arriving 1.4s ease-in-out infinite alternate}}
@media (prefers-reduced-motion:reduce){.item .mbox .fade{transition:none}}
@keyframes arriving{from{transform:translateX(0)}to{transform:translateX(300%)}}`;

const ARRIVAL_SCRIPT = `(function(){
var base=location.pathname.replace(/\\/$/,''),root=document.querySelector('[data-seamless]');
var qs=location.search;if(root&&!/[?&]view=/.test(qs))qs+=(qs?'&':'?')+'view=frame';
function state(box){return box.getAttribute('data-state');}
function fail(box){box.setAttribute('data-state','failed');var bar=box.querySelector('.bar');if(bar)bar.parentNode.removeChild(bar);var note=box.querySelector('.note');if(note)note.textContent=box.getAttribute('data-failed');}
function swap(box,next){
  var spare=box.nextElementSibling,button=next.nextElementSibling;
  /* A channel's picture is as large as its own pixels, which are only known now that it is here:
     its box takes that size at once, a small one is not left standing large (CCB-S6-055). */
  var had=box.querySelector('.sizer'),has=next.querySelector('.sizer');
  if(had&&has&&box.closest('.st-ch')){['width','height','viewBox'].forEach(function(a){had.setAttribute(a,has.getAttribute(a));});box.classList.toggle('tall',next.classList.contains('tall'));}
  Array.prototype.slice.call(next.children).forEach(function(node){
    if(node.classList.contains('sizer')||node.classList.contains('soft'))return;
    node.classList.add('fade');
    var show=function(){node.classList.add('shown');};
    var media=node.tagName==='A'?node.querySelector('img')||node:node;
    media.addEventListener(media.tagName==='VIDEO'?'loadeddata':'load',show);
    setTimeout(show,media.tagName==='IMG'?4000:600);
    if(media.tagName==='IMG'){media.loading='eager';media.classList.add('ok');}
    box.appendChild(node);
  });
  box.setAttribute('data-state','ready');
  setTimeout(function(){Array.prototype.slice.call(box.querySelectorAll('.bar,.note')).forEach(function(n){n.parentNode.removeChild(n);});},320);
  if(spare&&spare.classList.contains('reserve')&&button)spare.parentNode.replaceChild(button,spare);
}
/* For the live update: true when the card on screen already is, or has just become, what came. */
window.cinderellaMedia=function(old,fresh){
  // A card may show another post beside its own: the question above an answer.
  old=old.querySelector('.own')||old;fresh=fresh.querySelector('.own')||fresh;
  var box=old.querySelector('.mbox'),next=fresh.querySelector('.mbox');
  if(!box||!next)return false;
  var a=old.querySelector('.body'),b=fresh.querySelector('.body');
  if((a?a.textContent:'')!==(b?b.textContent:''))return false;
  if(state(box)==='arriving'){if(state(next)==='ready')swap(box,next);else if(state(next)==='failed')fail(box);return true;}
  return state(box)===state(next)||state(box)==='failed'&&state(next)!=='ready';
};
var busy={};
function poll(){
  if(document.hidden)return;
  Array.prototype.forEach.call(document.querySelectorAll('.mbox[data-state="arriving"]'),function(box){
    if(Date.now()>Number(box.getAttribute('data-until'))){fail(box);return;}
    var id=box.getAttribute('data-id');if(busy[id])return;busy[id]=1;
    fetch(base+'/card/'+id+qs,{credentials:'omit'}).then(function(r){return r.ok?r.json():null;}).then(function(d){
      busy[id]=0;if(!d||!d.html||state(box)!=='arriving')return;
      var t=document.createElement('template');t.innerHTML=d.html;var next=t.content.querySelector('.mbox[data-id="'+id+'"]');
      if(!next)return;if(state(next)==='ready')swap(box,next);else if(state(next)==='failed')fail(box);
    }).catch(function(){busy[id]=0;});
  });
}
setInterval(poll,3000);
})();`;

// Animated pictures live in the same boxes and on the same pages (CCB-S6-012).
// So does what opens in the full view (CCB-S6-025): wherever a row's picture is, its opener is.
export const ARRIVE_CSS = `${BOX_CSS}\n${GIF_CSS}\n${OPENER_CSS}`;
export const ARRIVE_SCRIPT = `${ARRIVAL_SCRIPT}\n${GIF_SCRIPT}\n${OPENER_SCRIPT}`;
