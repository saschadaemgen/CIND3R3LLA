/**
 * The stream's window on a website's home page (`view=teaser`, CCB-S6-055): a window of a fixed
 * height in which one post rests whole in the middle until it is read, and the next one comes up
 * from below.
 *
 * IT IS THE SAME LIST. The posts, the publication gate, the live check and withdrawing are the
 * stream's own (`talk-client.ts`); the window only decides where each post stands. It never moves a
 * post in the document: the order is a CSS `order`, so loading and reconciling work as they did.
 * A post that leaves the list leaves the window in the same turn.
 *
 * THE HEIGHTS ARE A CONTRACT with the website (docs/wire-format.md): 752 px, 782 from 660 px of
 * window width downwards, 722 on a phone (a frame of 480 px and less). `room=1` leaves 40 px around
 * the window (18 on a phone) for the glow and the reported height includes it.
 *
 * `String.raw`, no backtick and no dollar-brace, nothing stored in the browser, no style attribute
 * in any markup (the page's policy refuses them; a script may set a style property).
 */

import { html, raw, type SafeHtml } from '../html.js';

/** The newest posts the window shows. A question with its answer is one. */
export const WINDOW_POSTS = 12;

export const WINDOW_WORDS = {
  en: { live: 'Live stream', pause: 'Pause', goOn: 'Go on', next: 'Next' },
  de: { live: 'Livestream', pause: 'Pause', goOn: 'Weiter', next: 'Weiter' },
} as const;

const PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.500v14H7zM13.500 5H17v14h-3.500z"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z"/></svg>';

export interface WindowParts {
  basePath: string;
  lang: string | undefined;
  title: string;
  /** Members, administrators, moderators and bots, as above the full stream. */
  size: SafeHtml | null;
  preview: boolean;
  /** The time of day as the figures show it before the script runs them. */
  time: string;
  nowIso: string;
  /** The stream list, as every view of the look has it. */
  list: SafeHtml;
  note: SafeHtml | null;
}

/** The window's frame around the list: head, posts, foot. */
export function windowFrame(p: WindowParts): SafeHtml {
  const w = WINDOW_WORDS[p.lang === 'de' ? 'de' : 'en'];
  return html`<div class="tv" id="tv">
  <div class="tv-h"><img class="tv-pic" src="${p.basePath}/avatar?size=mid${p.preview ? '&look=new' : ''}" alt="" width="68" height="68" /><b class="tv-title">${p.title}</b><span class="tv-live">${w.live}</span>${p.size}</div>
  <div class="tv-run" id="tv-run">${p.note}${p.list}</div>
  <div class="tv-f"><time id="tv-time" data-now="${p.nowIso}">${p.time}</time><span class="tv-ticks" id="tv-ticks" aria-hidden="true"></span><button type="button" id="tv-hold">${raw(PAUSE)}<span>${w.pause}</span></button></div>
</div>`;
}

export const WINDOW_CSS = `.v-teaser .st{overflow-x:clip}
.v-teaser.room .st{padding:40px}
.tv{container:tv/inline-size;position:relative;--c:18px}
/* One line, the same on all four sides, above head and foot too. */
.tv::after{content:"";position:absolute;z-index:6;inset:0;pointer-events:none;background:color-mix(in srgb,var(--accent) 72%,#000);clip-path:polygon(evenodd,var(--c) 0,100% 0,100% calc(100% - var(--c)),calc(100% - var(--c)) 100%,0 100%,0 var(--c),var(--c) 0,calc(var(--c) + .83px) 2px,2px calc(var(--c) + .83px),2px calc(100% - 2px),calc(100% - var(--c) - .83px) calc(100% - 2px),calc(100% - 2px) calc(100% - var(--c) - .83px),calc(100% - 2px) 2px,calc(var(--c) + .83px) 2px)}
.tv-h,.tv-f{position:relative;display:flex;align-items:center;gap:14px;background:var(--bubble);color:var(--quiet);font-size:16px;line-height:1.3;white-space:nowrap}
.tv-h{height:58px;padding:0 20px 0 18px;clip-path:polygon(var(--c) 0,100% 0,100% 100%,0 100%,0 var(--c))}
.tv-pic{flex:none;width:34px;height:34px;border-radius:50%;object-fit:cover}
.tv-title{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--fg);font-size:18px;font-weight:700}
.tv-live{flex:none}
.tv-h .size{flex:none;flex-wrap:nowrap;gap:14px;margin-left:auto;padding:0;font-size:16px;line-height:24px}
.tv-h .size:has(.fact:not([hidden])){padding-bottom:0}
.tv-run{position:relative;display:flow-root;height:640px;margin:0 22px;overflow:clip;-webkit-mask:linear-gradient(transparent,#000 13%,#000 87%,transparent);mask:linear-gradient(transparent,#000 13%,#000 87%,transparent)}
/* A menu that is open is not faded with what lies under it. */
.tv-run.open{-webkit-mask:none;mask:none}
.tv-f{height:54px;padding:0 22px 0 18px;gap:20px;clip-path:polygon(0 0,100% 0,100% calc(100% - var(--c)),calc(100% - var(--c)) 100%,0 100%)}
.tv-f time{min-width:8ch;color:var(--fg);font:500 15px/1 'JetBrains Mono',ui-monospace,monospace;font-variant-numeric:tabular-nums}
.tv-ticks{flex:1;display:flex;gap:6px;min-width:0}
.tv-ticks i{position:relative;flex:1;height:4px;overflow:hidden;background:color-mix(in srgb,var(--fg) 18%,transparent)}
.tv-ticks b{position:absolute;inset:0;background:var(--accent);transform-origin:0 50%;transform:scaleX(0);transition:transform 100ms linear}
.tv-f button{display:flex;flex:none;align-items:center;justify-content:flex-end;gap:8px;min-width:96px;height:44px;color:var(--fg);font-size:16px;font-weight:700}
.tv-f button svg{width:20px;height:20px;fill:currentColor}
@media (hover:hover){.tv-f button:hover{color:var(--mark)}}
.tv-light{position:absolute;z-index:7;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;fill:none}
.tv-light path{stroke:#fff;stroke-width:2;opacity:0}
.tv-spark{position:absolute;z-index:7;left:0;top:0;width:80px;height:80px;border-radius:50%;opacity:0;pointer-events:none;offset-rotate:0deg;offset-anchor:50% 50%;background:radial-gradient(closest-side,rgba(255,214,238,.55),color-mix(in srgb,var(--accent) 34%,transparent) 34%,transparent)}
.tv .report-ok{position:absolute;z-index:8;left:0;right:0;top:0;margin:12px}
.tv #stream-list{--gap:64px;--over:16px;position:static;display:flow-root;padding:0}
.tv .items{position:absolute;left:0;right:0;top:0;display:flex;flex-direction:column;will-change:transform}
.tv .items>li.goes{padding-bottom:36px}
.tv .items>li{opacity:.34;transition:opacity 1000ms var(--e)}.tv .items>li.on{opacity:1}
.tv .pager,.tv .fresh,.tv .stream-status{display:none}
.tv .empty{position:absolute;inset:0;display:grid;place-items:center;padding:24px}
.v-teaser .tv .st-m{--u:1.5px}
.v-teaser .tv .turn{width:100%;align-items:center;gap:36px}
.v-teaser .tv .turn.solo>.st-m{width:min(580px,100% - 60px);margin:0}
.v-teaser .tv .turn.pair>.st-m{width:min(480px,100% - 160px);margin:0 100px 0 0}
.v-teaser .tv .turn.pair>.st-m.her{margin:0 0 0 100px}
/* Share and report stand below the post; what they open stands above them, inside the window. */
.v-teaser .tv .acts{left:auto;right:0;bottom:auto;top:calc(100% + 4px);transform:none}.v-teaser .tv .her .acts{right:auto;left:0}.v-teaser .tv .acts summary{width:34px;height:34px}
.v-teaser .tv .st-ch .acts{left:50%;right:auto;top:calc(100% + 4px);transform:translate(-50%,0)}
.v-teaser .tv .acts details>:not(summary){top:auto;bottom:calc(100% + 10px)}
.tv .ln{gap:18px;font-size:16px}.tv .ln img,.tv .ln .ini{width:30px;height:30px}.tv .ln b{font-size:17px}.tv .ln small{font-size:16px}
.tv .st-ch>.ch-top{width:min(100%,600px)}
.tv .sign{width:68px;height:68px;border-width:4px}.tv .sign .ini{font-size:28px}
.tv .st-ch .tx{max-width:600px;font-size:19px}
.tv .st-ch>.st-seg{margin-top:18px}.tv .st-ch .mbox,.tv .st-ch img.media{max-width:min(600px,100%)}
.tv .st-ch .st-seg .mbox>.sizer{max-height:330px}
.tv .st-ch .video-card{max-width:600px}
/* A fan of 190 by 242 pictures, closer together and smaller where five of them need it. */
.tv .fan{container-type:inline-size;--n:2;--w:min(190px,49cqw)}
.tv .fan.n3{--n:3;--w:min(190px,40cqw)}.tv .fan.n4{--n:4;--w:min(190px,32cqw)}.tv .fan.n5{--n:5;--w:min(190px,27cqw)}
.tv .fan .p{width:var(--w);height:auto;aspect-ratio:190/242;margin:0 min(-22px,(99cqw - (var(--n) + .14)*var(--w))/(2*var(--n) - 2))}
@media (hover:hover){.tv .fan:hover .p{margin:0 min(5px,(99cqw - var(--n)*var(--w))/(2*var(--n) - 2))}}
.tv .item img.media:not(.fill img){max-width:100%}
/* Words that do not fit between the two soft edges are cut at a line's end. */
.tv .cutw{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}
.tv .tv-more{display:block;margin:6px 0 0;padding:4px 0;font-size:17px;font-weight:700;color:var(--fg);text-decoration:underline;text-decoration-color:var(--mark);text-decoration-thickness:2px;text-underline-offset:5px;white-space:nowrap}
.tv .st-ch .tv-more{margin:10px auto 0}
@container tv (max-width:660px){.tv-h{flex-wrap:wrap;height:88px;align-content:center;gap:4px 10px}.tv-pic{width:30px;height:30px}.tv-h .size{width:100%;justify-content:space-between;gap:6px;margin:0;font-size:14.5px}.tv-title{max-width:calc(100% - 130px)}}
@media (max-width:480px){.v-teaser.room .st{padding:18px}
.tv-h{padding:0 14px}.tv-f{gap:14px;padding:0 16px 0 14px}.tv-ticks{gap:4px}.tv-run{height:580px;margin:0 6px}
.tv-spark{width:36px;height:36px}
.tv #stream-list{--gap:52px}.tv .items>li.goes{padding-bottom:30px}
.v-teaser .tv .st-m{--u:1.3px}
.v-teaser .tv .turn{gap:30px;align-items:stretch}
.v-teaser .tv .turn.solo>.st-m{width:auto;margin:0 18px}
.v-teaser .tv .turn.pair>.st-m{width:auto;margin:0 26px 0 18px}.v-teaser .tv .turn.pair>.st-m.her{margin:0 18px 0 26px}
.tv .ln{gap:14px;font-size:15px}.tv .ln b{font-size:16px}.tv .ln small{font-size:15px}
.tv .st-ch .tx{font-size:17px}
.tv .fan .p{width:114px;height:148px;margin:0 -14px}.tv .fan.n4 .p{margin:0 -28px}.tv .fan.n5 .p{margin:0 -38px}}
html:not(.js) .tv-run{height:auto;-webkit-mask:none;mask:none}
html:not(.js) .tv .items{position:static}html:not(.js) .tv .items>li{opacity:1}html:not(.js) .tv .items>li:not([hidden])~li{display:none}
html:not(.js) .tv-f{display:none}`;

export const WINDOW_SCRIPT = String.raw`(function(){'use strict';
var W=window,D=document,H=D.documentElement,tv=D.getElementById('tv');if(!tv)return;
var run=D.getElementById('tv-run'),L=run.querySelector('ul.items'),TK=D.getElementById('tv-ticks'),btn=D.getElementById('tv-hold'),clock=D.getElementById('tv-time');
var CFG=JSON.parse(D.getElementById('talk-cfg').textContent),T=CFG.words,WW=/*WINDOW_WORDS*/[CFG.lang];
var RM=!W.matchMedia||matchMedia('(prefers-reduced-motion: reduce)').matches||!H.animate,E='cubic-bezier(.32,.72,0,1)';
var ring=[],cur=0,y=0,anim=null,arrived=null,left=0,total=1,stopped=false,hover=false,touched=0,seen=true,started=false,newest='';
function $(s,r){return (r||D).querySelector(s);}
function $$(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s));}
function el(id){return D.getElementById('msg-'+id);}
function idOf(li){return li.id.slice(4);}
function posts(){return $$(':scope>li.item',L).filter(function(x){return !x.hidden&&!x.classList.contains('gone');});}
function put(v){y=v;L.style.transform='translate3d(0,'+v+'px,0)';}

/* ── where each post stands ── */
function order(){
  ring.forEach(function(id,i){var x=el(id);if(x)x.style.order=i;});
  // A line stands where the source changes, and the newest post always carries one: the window goes round.
  ring.forEach(function(id,i){var x=el(id),p=el(ring[(i-1+ring.length)%ring.length]);if(x)x.classList.toggle('cut',ring.length<2||id===newest||!p||p.getAttribute('data-src')!==x.getAttribute('data-src'));});
}
function mark(){
  ring.forEach(function(id,i){var x=el(id);if(!x)return;x.classList.add('in');x.classList.toggle('on',i===cur);x.inert=i!==cur;});
  ticks();
}
/* What stands there, without the air around it: the bubbles or the announcement. */
function box(li){
  var top=Infinity,bottom=-Infinity;
  $$(':scope>.turn>.st-m,:scope>.st-ch',li).forEach(function(e){var r=e.getBoundingClientRect();if(!r.height)return;top=Math.min(top,r.top);bottom=Math.max(bottom,r.bottom);});
  if(top===Infinity){var r=li.getBoundingClientRect();top=r.top;bottom=r.bottom;}
  return {top:top,bottom:bottom,height:bottom-top};
}
function aim(){
  var x=ring.length&&el(ring[cur]);if(!x)return y;var b=box(x),l=L.getBoundingClientRect().top;
  return run.clientHeight/2-((b.top+b.bottom)/2-l);
}
/* One post before the resting one stands above it, the others below. */
function level(){
  var x=el(ring[cur]),was=x?x.getBoundingClientRect().top:0;
  if(ring.length>2){while(cur<1){ring.unshift(ring.pop());cur++;}}
  while(cur>1){ring.push(ring.shift());cur--;}
  order();
  if(x)put(y+was-x.getBoundingClientRect().top);
}

/* ── whole, or smaller, or cut at a line's end ── */
var room=function(){return run.clientHeight*.74;};
function unfit(li){
  $$('.tv-more',li).forEach(function(b){b.remove();});
  $$('.cutw',li).forEach(function(b){b.classList.remove('cutw');b.style.webkitLineClamp='';});
  $$('[data-fit]',li).forEach(function(e){e.style.maxHeight='';e.style.width='';e.style.zoom='';e.removeAttribute('data-fit');});
}
function fit(li){
  unfit(li);var most=room();if(box(li).height<=most+1)return;
  // A picture becomes smaller.
  var pics=$$('.mbox>.sizer,.st-seg .mbox>img.media,.st-seg>a.zoom>img.media,.st-seg>img.media,.video-card,.song-cover',li).filter(function(p){return p.getClientRects().length;});
  pics.forEach(function(p){
    var over=box(li).height-most;if(over<=1)return;var h=p.getBoundingClientRect().height;if(h<=120)return;
    var to=Math.max(120,h-over);p.setAttribute('data-fit','1');
    if(p.classList.contains('video-card')){p.style.zoom=String(to/h);return;}
    p.style.maxHeight=to+'px';if(p.tagName==='IMG')p.style.width='auto';
  });
  $$('.fan',li).forEach(function(f){var over=box(li).height-most;if(over<=1)return;var h=f.getBoundingClientRect().height;f.setAttribute('data-fit','1');f.style.zoom=String(Math.max(.5,(h-over)/h));});
  // Words are cut at a line's end, the longest first.
  var bodies=$$(':scope>.turn .st-txt>.body,:scope>.st-ch>.tx>.body',li);
  bodies.sort(function(a,b){return b.offsetHeight-a.offsetHeight;});
  bodies.forEach(function(b){
    var over=box(li).height-most;if(over<=1)return;
    var lh=parseFloat(getComputedStyle(b).lineHeight)||28,lines=Math.round(b.offsetHeight/lh),keep=Math.max(2,lines-Math.ceil((over+38)/lh));
    if(keep>=lines)return;
    b.classList.add('cutw');b.style.webkitLineClamp=String(keep);
    var more=D.createElement('button');more.type='button';more.className='tv-more';more.textContent=T.readAll;
    more.setAttribute('data-view','m'+idOf(li));more.setAttribute('data-read','1');
    var host=b.parentNode;if(host.classList.contains('tx'))host.after(more);else host.appendChild(more);
  });
  // Whatever is still too tall is shown smaller as a whole: what rests is whole.
  var rest=box(li).height;
  if(rest>most+1)$$(':scope>.turn,:scope>.st-ch',li).forEach(function(e){e.setAttribute('data-fit','1');e.style.zoom=String(Math.max(.4,most/rest));});
}
function fitAll(){ring.forEach(function(id){var x=el(id);if(x)fit(x);});}
function settlePlace(){if(anim)return;put(aim());}

/* ── the list changed ── */
function sync(){
  var now=posts(),ids=now.map(idOf);
  if(!ids.length){ring=[];cur=0;TK.textContent='';return;}
  var was=ring[cur],known={};ring.forEach(function(i){known[i]=1;});
  var fresh=ids.filter(function(i){return !known[i];});
  var gone=ring.filter(function(i){return ids.indexOf(i)<0;});
  newest=ids[0];
  if(!gone.length&&!fresh.length){order();mark();dress();settlePlace();return;}
  if(anim){anim.finish();arrived();}
  was=ring[cur];
  if(!started||!ring.length){ring=ids.slice();cur=0;if(ring.length>2){ring.unshift(ring.pop());cur=1;}}
  else{
    // Where the resting one is in what stays, or, when it left, the one that follows it.
    var at=cur,keep=[];
    ring.forEach(function(i,n){if(ids.indexOf(i)>=0){keep.push(i);}else if(n<cur){at--;}});
    ring=keep;var lost=was!==undefined&&ids.indexOf(was)<0;
    if(lost){
      // Its successor takes the place at once; a new one, when there is one, takes it first.
      if(ring.length)at=at%ring.length;else at=0;
      ring.splice.apply(ring,[at,0].concat(fresh));cur=at;
      var x=el(ring[cur]);total=left=x?stay(x):total;
    }else{
      cur=Math.max(0,ring.indexOf(was));
      // A really new post takes the next place. One that goes on with a conversation stands behind
      // the word before it, so that nobody reads an answer before its question.
      fresh.slice().reverse().filter(function(i){
        var t=(el(i).talk||[]),n=t.indexOf(i),k=n;while(--k>=0){var a=ring.indexOf(t[k]);if(a>=0){ring.splice(a+1,0,i);if(a<cur)cur++;return false;}}
        for(k=n+1;k<t.length;k++){a=ring.indexOf(t[k]);if(a>=0){ring.splice(a,0,i);if(a<=cur)cur++;return false;}}
        return true;
      }).forEach(function(i){ring.splice(cur+1,0,i);});
      if(fresh.length)left=Math.min(left,900);
    }
  }
  order();dress();level();mark();settlePlace();
}
/* A post that is new on the page, also one whose card was replaced, is fitted once. */
function dress(){
  if(!started)return;
  ring.forEach(function(id){var x=el(id);if(x&&!x.tvFitted){x.tvFitted=1;fit(x);watch(x);}});
}

/* ── the clock of the window ── */
function stay(li){
  var n=0;$$(':scope>.turn .st-txt>.body,:scope>.st-ch>.tx>.body',li).forEach(function(b){n+=b.textContent.trim().length;});
  var picture=!!$('.st-seg img,.st-seg video,.st-seg .video-card',li);
  return Math.min(16000,3600+n*48+(picture?1800:0));
}
function ticks(){
  var ids=posts().map(idOf),at=ids.indexOf(ring[cur]);
  while(TK.children.length<ids.length){var i=D.createElement('i');i.appendChild(D.createElement('b'));TK.appendChild(i);}
  while(TK.children.length>ids.length)TK.lastChild.remove();
  Array.prototype.forEach.call(TK.children,function(t,n){
    var f=t.firstChild,v=n===at?(RM?1:Math.max(0,Math.min(1,1-left/total))):0;
    t.className=n===at?'on':'';f.style.transition=v?'':'none';f.style.transform='scaleX('+v+')';
  });
}
function step(){
  if(ring.length<2)return;
  if(cur+1>=ring.length){var x=el(ring[cur]),w=x?x.getBoundingClientRect().top:0;ring.push(ring.shift());cur--;order();if(x)put(y+w-x.getBoundingClientRect().top);}
  var from=y;cur++;mark();var to=aim();
  var done=function(){anim=null;level();mark();settlePlace();var n=el(ring[cur]);total=left=n?stay(n):total;ticks();};
  arrived=done;
  if(RM){put(to);done();return;}
  put(to);
  var a=anim=L.animate([{transform:'translate3d(0,'+from+'px,0)'},{transform:'translate3d(0,'+to+'px,0)'}],{duration:1100,easing:E});
  a.onfinish=function(){if(anim===a)done();};
}
/* Nothing moves while somebody is at it, or cannot see it. */
function waiting(){
  if(stopped||hover||anim||D.hidden||!seen||RM||Date.now()<touched)return true;
  var a=D.activeElement;if(a&&a!==D.body&&run.contains(a)&&a.matches(':focus-visible'))return true;
  if(Array.prototype.some.call(run.querySelectorAll('audio,video:not(.gif-video)'),function(m){return !m.paused&&!m.ended;}))return true;
  var x=ring.length&&el(ring[cur]);if(x&&$('iframe.video-frame',x))return true;
  if($('details[open]',run))return true;
  var s=W.cinderellaStream;return !!(s&&s.open&&s.open());
}
function beat(){
  if(!started||ring.length<2){return;}
  if(waiting()){ticks();return;}
  left-=100;if(left<=0)step();else ticks();
}
var zoneClock;try{zoneClock=new Intl.DateTimeFormat('en-GB',{timeZone:CFG.zone,hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});}catch(e){}
var skew=clock?Date.parse(clock.getAttribute('data-now'))-Date.now():0;
function tell(){if(clock&&zoneClock)clock.textContent=zoneClock.format(new Date(Date.now()+(isNaN(skew)?0:skew)));}

function label(){
  var t=RM?WW.next:stopped?WW.goOn:WW.pause;
  btn.innerHTML=(RM||stopped?/*PLAY*/'':/*PAUSE*/'')+'<span></span>';btn.lastChild.textContent=t;
  if(!RM)btn.setAttribute('aria-pressed',String(stopped));
}

/* ── now and then a light runs once around the edge ── */
var NS='http://www.w3.org/2000/svg',light=null,spark=null,d='';
function draw(){
  var w=tv.clientWidth,h=tv.clientHeight,c=18;if(!w||!light)return;
  d='M'+(c+.4)+' 1H'+(w-1)+'V'+(h-c-.4)+'L'+(w-c-.4)+' '+(h-1)+'H1V'+(c+.4)+'Z';
  light.setAttribute('viewBox','0 0 '+w+' '+h);light.textContent='';
  // All lengths share their front end, so that it looks like a light with a tail.
  for(var i=0;i<14;i++){
    var n=17*Math.pow(1-i/14,1.5)+.5,p=D.createElementNS(NS,'path');
    p.setAttribute('pathLength','100');p.setAttribute('d',d);p.setAttribute('stroke-dasharray',n+' '+(100-n));p.setAttribute('data-n',n);p.setAttribute('data-o',.1+.016*i);light.appendChild(p);
  }
  spark.style.offsetPath='path("'+d+'")';
}
function shine(){
  if(RM||D.hidden||!seen||!light)return;
  var t={duration:4600,easing:'cubic-bezier(.45,.05,.35,1)'};
  spark.animate([{offsetDistance:'0%',opacity:0},{opacity:1,offset:.1},{opacity:1,offset:.86},{offsetDistance:'100%',opacity:0}],t);
  Array.prototype.forEach.call(light.children,function(p){
    var n=+p.getAttribute('data-n'),o=+p.getAttribute('data-o');
    p.animate([{strokeDashoffset:n,opacity:0},{opacity:o,offset:.1},{opacity:o,offset:.86},{strokeDashoffset:n-100,opacity:0}],t);
  });
}

var watched=W.WeakSet?new WeakSet():null;
var sizes=W.ResizeObserver?new ResizeObserver(function(){settlePlace();}):null;
function watch(x){if(sizes&&watched&&!watched.has(x)){watched.add(x);sizes.observe(x);}}
function refit(li){if(anim)return;fit(li);order();settlePlace();}

function start(){
  if(started)return;sync();started=true;
  dress();order();mark();settlePlace();
  var x=ring.length&&el(ring[cur]);total=left=x?stay(x):1;ticks();label();tell();
  setInterval(beat,100);setInterval(tell,1000);
  btn.addEventListener('click',function(){if(RM){step();return;}stopped=!stopped;label();});
  run.addEventListener('pointerenter',function(e){if(e.pointerType==='mouse')hover=true;});
  run.addEventListener('pointerleave',function(e){if(e.pointerType==='mouse')hover=false;});
  run.addEventListener('pointerdown',function(e){if(e.pointerType!=='mouse')touched=Date.now()+9000;});
  // A picture that arrives, or a menu that opens, changes what a post needs.
  ['load','loadedmetadata'].forEach(function(n){run.addEventListener(n,function(e){var li=e.target.closest&&e.target.closest('li.item');if(li)refit(li);},true);});
  run.addEventListener('toggle',function(){run.classList.toggle('open',!!$('details[open]',run));},true);
  var width=run.clientWidth;
  if(W.ResizeObserver)new ResizeObserver(function(){if(run.clientWidth===width)return;width=run.clientWidth;draw();fitAll();order();settlePlace();}).observe(run);
  if(D.fonts&&D.fonts.ready)D.fonts.ready.then(function(){fitAll();settlePlace();});
  if(W.IntersectionObserver)new IntersectionObserver(function(es){var e=es[es.length-1];seen=e.intersectionRatio>=.45;},{threshold:[0,.25,.45,.6,.8,1]}).observe(tv);
  if(!RM){
    light=D.createElementNS(NS,'svg');light.setAttribute('class','tv-light');light.setAttribute('aria-hidden','true');
    spark=D.createElement('span');spark.className='tv-spark';spark.setAttribute('aria-hidden','true');
    tv.appendChild(light);tv.appendChild(spark);draw();
    if(W.ResizeObserver)new ResizeObserver(draw).observe(tv);
    setTimeout(function(){shine();setInterval(shine,13000);},3000);
  }
}
W.cinderellaWindow={sync:sync,start:start};
})();`
  .replace('/*WINDOW_WORDS*/', () => JSON.stringify(WINDOW_WORDS))
  .replace("/*PLAY*/''", () => JSON.stringify(PLAY))
  .replace("/*PAUSE*/''", () => JSON.stringify(PAUSE));
