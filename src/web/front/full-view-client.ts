/**
 * The full view's client code (CCB-S6-025, D-286): the view document's script and styles,
 * and the stream's half of the contract.
 *
 * THREE WINDOWS. The stream frame, the host page, and the view frame the host creates. The
 * two frames are documents of this origin; the host is somebody else's page.
 *
 *   stream frame  -> host : cinderellaEmbedLightboxWarm / cinderellaEmbedLightbox /
 *                           cinderellaEmbedLightboxAt
 *   host -> stream frame  : cinderellaEmbedLightboxOpened / ...Shown / ...Where / ...Closed
 *   view frame   -> host  : cinderellaLightboxReady / ...Shown / ...Where / ...Closing /
 *                           ...Closed
 *   host -> view frame    : cinderellaLightboxShow / ...At / ...Close
 *
 * TRUST. Both documents listen to `window.parent` and to nobody else, and `MSG_CORE` below
 * is the ONLY reader of a message: an object with exactly one known key whose value is
 * exactly `true`, `{item}` or `{item, rect}`. A token is `[A-Za-z0-9_-]{1,64}`, a rect is
 * four finite numbers. An extra field makes the whole message nothing, so an address, a
 * path or markup has no way in. Everything the view shows it asks THIS origin for.
 *
 * THE TWO DOCUMENTS ALSO KNOW EACH OTHER DIRECTLY, because they share an origin and a
 * parent: the view looks through `parent.frames` for a window of its own origin that
 * carries `cinderellaStream`. A page of another origin cannot do that, which is the point.
 * Four things travel this way and none of them through a message: the row's already
 * decoded picture (so the flight starts on the first frame instead of after a download),
 * the visitor's filters (so Previous and Next walk what the stream shows), silence (one
 * sound at a time across both documents), and that this opening is a slideshow (`takeShow`,
 * CCB-S6-027). Without it everything still works, later and
 * with two possible sounds.
 *
 * PER FRAME ONLY `transform` AND `opacity` CHANGE, and three canvases are drawn: the light
 * behind the picture, the blur of a cut, and the instrument's string. That is why the light on
 * arrival is built from layers that move and fade (a turning ray behind a ring mask, a highlight
 * that is translated), why the picture's ring and shadow are an element of their own, and why
 * nothing here animates a filter, a gradient's angle or a corner's radius.
 *
 * NOTHING IS STORED: no cookie, no local or session storage. The sound choice lives in a
 * variable. `verify:full-view` scans both scripts for the storage interfaces by name.
 *
 * The scripts are `String.raw`, so a backslash here is a backslash in the browser. They
 * must not contain a backtick or a dollar-brace.
 */

import { LIGHT_CORE } from './light-client.js';
import { MEGAPHONE_PATH, SIGN } from './sources.js';
import { BLUR_CORE, SHOW_CORE, SHOW_CSS, SHOW_VIEW, SHOW_WORDS } from './slideshow-client.js';

export const VIEW_WORDS = {
  en: {
    ...SHOW_WORDS.en,
    title: 'Full view',
    close: 'Close',
    share: 'Share',
    download: 'Download',
    prev: 'Previous',
    next: 'Next',
    play: 'Play or pause',
    position: 'Position in the video',
    sound: 'Sound',
    soundOn: 'Sound is on',
    soundOff: 'Sound is off',
    cleaned: 'Metadata removed',
    cleanedTip:
      'Location, camera and other hidden file details were removed before this was published.',
    openVideo: 'Play video',
    openChannel: 'Open this channel in SimpleX',
    from: 'in',
  },
  de: {
    ...SHOW_WORDS.de,
    title: 'Vollansicht',
    close: 'Schließen',
    share: 'Teilen',
    download: 'Herunterladen',
    prev: 'Zurück',
    next: 'Weiter',
    play: 'Abspielen oder anhalten',
    position: 'Position im Video',
    sound: 'Ton',
    soundOn: 'Ton ist an',
    soundOff: 'Ton ist aus',
    cleaned: 'Metadaten entfernt',
    cleanedTip:
      'Ort, Kamera und andere versteckte Dateiangaben wurden vor der Veröffentlichung entfernt.',
    openVideo: 'Video abspielen',
    openChannel: 'Diesen Kanal in SimpleX öffnen',
    from: 'aus',
  },
} as const;

/**
 * The one reader of a message, shared by both documents so they cannot disagree about what
 * a message is. `read(data, shapes)` returns `{name, item?, rect?}` or null.
 *
 * Shapes: 't' exactly true; 'i' `{item}`; 'r' `{item, rect}`; 'n' `{item, rect}` where the
 * rect may be null.
 */
export const MSG_CORE = String.raw`
var TOKEN=/^[A-Za-z0-9_-]{1,64}$/;
function fin(n){return typeof n==='number'&&isFinite(n);}
function only(o,keys){if(!o||typeof o!=='object'||Array.isArray(o))return false;var k=Object.keys(o);if(k.length!==keys.length)return false;for(var i=0;i<keys.length;i++){if(k.indexOf(keys[i])<0)return false;}return true;}
function isTok(t){return typeof t==='string'&&TOKEN.test(t);}
function rectOk(r){return only(r,['x','y','w','h'])&&fin(r.x)&&fin(r.y)&&fin(r.w)&&fin(r.h)?{x:r.x,y:r.y,w:r.w,h:r.h}:null;}
function read(d,shapes){
  if(!d||typeof d!=='object'||Array.isArray(d))return null;
  var k=Object.keys(d);if(k.length!==1)return null;
  var name=k[0];if(!Object.prototype.hasOwnProperty.call(shapes,name))return null;
  var shape=shapes[name],v=d[name];
  if(shape==='t')return v===true?{name:name}:null;
  if(shape==='i')return only(v,['item'])&&isTok(v.item)?{name:name,item:v.item}:null;
  if(!only(v,['item','rect'])||!isTok(v.item))return null;
  if(v.rect===null)return shape==='n'?{name:name,item:v.item,rect:null}:null;
  var r=rectOk(v.rect);return r?{name:name,item:v.item,rect:r}:null;
}`;

export const VIEW_CSS = `*{box-sizing:border-box}
html,body{margin:0;padding:0;height:100%;background:transparent;overflow:hidden}
body{font:400 16px/1.4 'Source Sans 3','Segoe UI',system-ui,sans-serif;color:#fff;-webkit-text-size-adjust:100%}
.lb{position:fixed;inset:0;overflow:hidden;overflow:clip;touch-action:none;-webkit-user-select:none;user-select:none;outline:none;-webkit-tap-highlight-color:transparent}
.lb[hidden],.lb [hidden]{display:none}
.lb-dim{position:absolute;inset:0;background:var(--bg);opacity:0;cursor:zoom-out;will-change:opacity}
/* A post of words that did not fit its place in the stream, read whole (CCB-S6-055). */
.lb-read{position:absolute;z-index:6;inset:0;display:flex;overflow:auto;overscroll-behavior:contain;touch-action:pan-y;padding:64px 16px 32px;-webkit-user-select:text;user-select:text}
.lb-read[hidden]{display:none}
.lb-read-card{box-sizing:border-box;width:min(720px,100%);margin:auto;padding:28px 30px;border-radius:14px;background:#141727;background:color-mix(in srgb,var(--fg) 7%,var(--bg));color:var(--fg);font-size:19px;line-height:1.55;overflow-wrap:anywhere}
.lb-read-part+.lb-read-part{margin-top:26px;padding-top:22px;border-top:2px solid var(--accent)}
.lb-read-who{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 14px;margin:0 0 12px;font-size:16px;opacity:.75}.lb-read-who b{font-size:19px;opacity:1}
.lb-read .body{margin:0;white-space:pre-wrap}.lb-read .body a{color:inherit}.lb-read .body code{font-family:'JetBrains Mono',ui-monospace,Consolas,monospace;font-size:.88em}
.lb-read .body .foot{font-size:.82em;opacity:.7}
.lb-read .body .secret{border-radius:3px;background:currentColor;-webkit-text-fill-color:transparent}.lb-read .body .secret:hover,.lb-read .body .secret:focus{background:transparent;-webkit-text-fill-color:currentColor}
.lb-read .lb-read-close{position:fixed;top:12px;right:12px}
.lb-aura{position:absolute;left:0;top:0;width:40px;height:40px;transform-origin:0 0;pointer-events:none;opacity:0;filter:blur(4px) saturate(1.9) brightness(1.5);-webkit-mask-image:radial-gradient(closest-side,#000 22%,transparent 96%);mask-image:radial-gradient(closest-side,#000 22%,transparent 96%);will-change:transform,opacity}
.lb-aura canvas{display:block;width:40px;height:40px}
.lb-flare{filter:blur(4px) saturate(1.9) brightness(2.7)}
.lb-frame{position:absolute;left:0;top:0;margin:0;transform-origin:0 0;will-change:transform,opacity;cursor:zoom-out}
.lb-tilt{position:absolute;inset:0;container-type:inline-size;will-change:transform,opacity}
.lb-shade{position:absolute;inset:0;border-radius:14px;box-shadow:0 0 0 1px rgba(255,255,255,.14),0 40px 110px -24px rgba(0,0,0,.9);will-change:opacity}
.lb-slide{position:absolute;inset:0;overflow:hidden;overflow:clip;background:#000;border-radius:14px}
.lb-media,.lb-media>*{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover;-webkit-user-drag:none}
.lb-glare{position:absolute;inset:0;overflow:hidden;pointer-events:none;opacity:0;transition:opacity .35s;mix-blend-mode:screen}
.lb-glare i{position:absolute;left:-60%;top:-60%;width:120%;height:120%;background:radial-gradient(closest-side,rgba(255,255,255,.13),transparent 70%);will-change:transform}
.lb-shine{position:absolute;top:0;bottom:0;left:-100%;width:300%;pointer-events:none;mix-blend-mode:screen;opacity:0;background:linear-gradient(105deg,transparent 44%,rgba(255,255,255,.2) 50%,transparent 56%)}
.lb-edge{position:absolute;inset:0;border-radius:inherit;padding:2px;pointer-events:none;opacity:0;overflow:hidden;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
.lb-edge i{position:absolute;display:block;background:conic-gradient(transparent 0 58%,rgba(255,255,255,.95) 86%,var(--accent) 95%,transparent 100%);will-change:transform}
.lb-ui{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .16s ease}
.lb.ready .lb-ui{opacity:1;transition:opacity .28s ease}
.lb.ready.idle .lb-ui:not(:has(:focus-visible)){opacity:0;transition:opacity .6s ease}
.lb.dragging .lb-ui{opacity:0;transition:opacity .12s ease}
@media (hover:hover) and (pointer:fine){.lb.ready:not(.idle):not(.dragging) .lb-glare{opacity:1}}
.lb-top{position:absolute;left:0;right:0;top:0;display:flex;justify-content:flex-end;align-items:flex-start;gap:10px;padding:12px 12px 34px;background:linear-gradient(rgba(4,5,13,.62),transparent)}
.lb-tools{display:flex;gap:8px}
.lb-btn{position:relative;flex:none;width:40px;height:40px;margin:0;padding:0;border-radius:50%;display:grid;place-items:center;border:1px solid rgba(255,255,255,.2);background:rgba(8,10,18,.52);color:#fff;-webkit-backdrop-filter:blur(14px) saturate(1.4);backdrop-filter:blur(14px) saturate(1.4);cursor:pointer;text-decoration:none;font:inherit;transition:background .15s,color .15s,border-color .15s,transform .12s}
.lb-btn::after{content:'';position:absolute;inset:-5px;border-radius:50%}
.lb.ready .lb-btn,.lb.ready .lb-video,.lb.ready button.lb-chip{pointer-events:auto}
.lb-btn svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.lb-btn svg .solid{fill:currentColor;stroke:none}
@media (hover:hover){.lb-btn:hover{background:#fff;color:#0A0B12;border-color:#fff}}
.lb-btn:active{transform:scale(.9)}
.lb-btn:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(255,255,255,.55)}
.lb-nav{position:absolute;top:50%;margin-top:-22px;width:44px;height:44px}
.lb-prev{left:12px}.lb-next{right:12px}
.lb-dock{--ink:#fff;--ink2:rgba(230,233,239,.74);--line:rgba(255,255,255,.16);--chip:rgba(255,255,255,.09);--track:rgba(255,255,255,.26);--name:color-mix(in srgb,var(--accent) 62%,#fff);position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;gap:10px;padding:76px 16px 14px;background:linear-gradient(transparent,rgba(4,5,13,.62) 34%,rgba(4,5,13,.9) 68%,rgba(4,5,13,.96))}
.lb-dock>*{opacity:0;transform:translateY(12px);transition:opacity .2s ease,transform .2s ease}
.lb.ready .lb-dock>*{opacity:1;transform:none;transition:opacity .4s ease,transform .5s cubic-bezier(.2,.8,.2,1)}
.lb.ready .lb-dock>:nth-child(2){transition-delay:.05s}
.lb.ready .lb-dock>:nth-child(3){transition-delay:.1s}
.lb-under{position:absolute;left:0;right:0;top:100%;padding:14px 2px 0;pointer-events:none;opacity:0;transition:opacity .16s ease}
.lb.ready .lb-under{opacity:1;transition:opacity .3s ease}
.lb.dragging .lb-under{opacity:0;transition:opacity .12s ease}
.lb-under .lb-dock{--ink:var(--fg);--ink2:color-mix(in srgb,var(--fg) 72%,transparent);--line:color-mix(in srgb,var(--fg) 24%,transparent);--chip:color-mix(in srgb,var(--fg) 8%,transparent);--track:color-mix(in srgb,var(--fg) 26%,transparent);--name:var(--accent);position:static;padding:0;background:none}
.lb-under .lb-chips{justify-content:flex-start}
.lb-under .lb-text{text-shadow:none}
.lb-video{display:none;align-items:center;gap:10px}
.is-video .lb-video{display:flex}
.lb-play,.lb-sound{width:36px;height:36px}
.lb-play .i-pause,.playing .lb-play .i-play{display:none}
.playing .lb-play .i-pause{display:block}
.lb-sound .i-off,.lb-sound.off .i-on{display:none}
.lb-sound.off .i-off{display:block}
.lb-bar{flex:1;height:24px;display:flex;align-items:center;cursor:pointer;touch-action:none}
.lb-bar i{position:relative;display:block;width:100%;height:4px;border-radius:4px;background:var(--track);overflow:hidden;transition:height .15s}
@media (hover:hover){.lb-bar:hover i{height:6px}}
.lb-bar b{position:absolute;left:0;top:0;bottom:0;width:100%;transform-origin:0 50%;transform:scaleX(0);background:var(--ink)}
.lb-bar:focus-visible{outline:none}
.lb-bar:focus-visible i{box-shadow:0 0 0 3px rgba(255,255,255,.55)}
.lb-clock{font:400 12px/1 'JetBrains Mono',ui-monospace,monospace;color:var(--ink);font-variant-numeric:tabular-nums;white-space:nowrap}
.lb-text{margin:0;max-width:62ch;color:var(--ink);font:400 16px/1.4 'Source Sans 3','Segoe UI',system-ui,sans-serif;text-shadow:0 1px 3px rgba(0,0,0,.7);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.lb-text a,.lb-foot a{color:inherit;text-underline-offset:2px;pointer-events:auto}
.lb-foot{max-width:62ch;color:var(--ink2);font:400 13px/18px 'Source Sans 3','Segoe UI',system-ui,sans-serif;overflow-wrap:anywhere}
.lb-foot p{margin:0}
.lb-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 14px}
.lb-author{display:flex;align-items:center;gap:10px;min-width:0}
.lb-ava{flex:none;width:40px;height:40px;border-radius:50%;object-fit:cover;display:grid;place-items:center;background:#262A38;color:#fff;font:700 17px/1 'Source Sans 3','Segoe UI',system-ui,sans-serif;box-shadow:0 0 0 2px rgba(255,255,255,.24)}
.bot .lb-ava,span.lb-ava{box-shadow:0 0 0 2px var(--accent)}
span.lb-ava{background:#0b0d18;font-weight:800;font-size:18px}
.chn span.lb-ava{box-shadow:0 0 0 2px rgba(255,255,255,.24)}
.lb-ava b{display:block;font:inherit;transform:translateY(.018em)}@supports (text-box:trim-both cap alphabetic){.lb-ava b{text-box:trim-both cap alphabetic;transform:none}}
.lb-who{display:block;color:var(--ink);font:700 16px/1.2 'Source Sans 3','Segoe UI',system-ui,sans-serif;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bot .lb-who{color:var(--name)}
a.lb-who{text-decoration:underline;text-decoration-color:rgba(255,255,255,.4);text-underline-offset:3px}
.chn .lb-ava{border-radius:10px}
.chn img.lb-ava{box-shadow:none;${SIGN}}
.chan{display:inline-flex;align-items:center;gap:5px;margin-top:2px;color:color-mix(in srgb,var(--accent) 62%,#fff);font:700 13px/1.3 'Source Sans 3','Segoe UI',system-ui,sans-serif}
.lb-from{display:block;margin-top:2px;font:400 13px/1.3 'Source Sans 3','Segoe UI',system-ui,sans-serif;color:var(--ink2)}
.lb-time{display:block;margin-top:2px;font:400 12px/1.2 'JetBrains Mono',ui-monospace,monospace;color:var(--ink2)}
.lb-chips{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px}
.lb-chip{position:relative;display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:999px;background:var(--chip);border:1px solid var(--line);font:500 12px/1 'JetBrains Mono',ui-monospace,monospace;color:var(--ink);white-space:nowrap;font-variant-numeric:tabular-nums}
.lb-chip.react{font:400 14px/1 'Source Sans 3','Segoe UI',system-ui,sans-serif}
button.lb-chip{cursor:help;margin:0}
button.lb-chip svg{width:14px;height:14px;fill:none;stroke:#4ADE9E;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
button.lb-chip:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(255,255,255,.55)}
.lb-tip{position:absolute;right:0;bottom:calc(100% + 10px);width:236px;padding:10px 12px;border-radius:10px;background:rgba(12,14,22,.97);border:1px solid rgba(255,255,255,.16);box-shadow:0 12px 32px rgba(0,0,0,.5);font:400 13.5px/1.4 'Source Sans 3','Segoe UI',system-ui,sans-serif;color:#E6E9EF;text-align:left;white-space:normal;opacity:0;transform:translateY(4px);pointer-events:none;transition:opacity .15s,transform .15s;z-index:2}
button.lb-chip:focus-visible .lb-tip,button.lb-chip.on .lb-tip{opacity:1;transform:none}
@media (hover:hover){button.lb-chip:hover .lb-tip{opacity:1;transform:none}}
.lb-pop{position:absolute;left:50%;top:50%;width:min(380px,calc(100% - 24px));transform:translate(-50%,-50%);padding:18px;border-radius:14px;background:rgba(12,14,22,.97);border:1px solid rgba(255,255,255,.16);box-shadow:0 24px 70px rgba(0,0,0,.6);color:#fff;-webkit-user-select:text;user-select:text;z-index:5}
.lb-pop .share-panel{display:flex;flex-direction:column;gap:14px}
.lb-pop .share-head{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:17px}
.lb-pop .share-close{width:44px;height:44px;margin:-10px -12px -10px 0;border:0;border-radius:50%;background:transparent;color:#fff;font:400 24px 'Source Sans 3',system-ui,sans-serif;cursor:pointer}
.lb-pop .share-nets{display:flex;flex-wrap:wrap;gap:8px}
.lb-pop .net{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:8px;color:#fff;font:600 16px 'Source Sans 3',system-ui,sans-serif;text-decoration:none;white-space:nowrap}
.lb-pop .share-address{display:flex;align-items:stretch;border:1px solid rgba(255,255,255,.22);border-radius:8px;overflow:hidden}
.lb-pop .share-address>span{flex:1;min-width:0;padding:11px 12px;font:400 14px 'JetBrains Mono',ui-monospace,monospace;color:rgba(230,233,239,.8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb-pop .share-copy{min-height:44px;border:0;padding:0 16px;background:var(--accent);color:#fff;font:700 15px 'Source Sans 3',system-ui,sans-serif;cursor:pointer;white-space:nowrap}
.lb-pop .share-copy .done,.lb-pop .share-copy.copied .do{display:none}
.lb-pop .share-copy.copied .done{display:inline}
.lb-pop :focus-visible{outline:2px solid #fff;outline-offset:2px}
@container (max-width:470px){
.lb-dock{padding:52px 12px 12px;gap:8px}
.lb-under .lb-dock{padding:0}
.lb-text{font-size:15px}
.lb-chips{justify-content:flex-start}
.lb-chip.dim{display:none}
.lb-tip{right:auto;left:0}
.lb-top{padding:10px 10px 30px}
.lb-prev{left:8px}.lb-next{right:8px}
.lb-nav{width:40px;height:40px;margin-top:-20px}
}
@container (max-width:330px){
.lb-chip.react{display:none}
.lb-ava{width:34px;height:34px}
.lb-who{font-size:15px}
}
@media (prefers-reduced-motion:reduce){.lb-ui,.lb-under,.lb-dock>*,.lb-glare,.lb-btn,.lb-tip{transition:none!important}.lb-dock>*{transform:none}}
${SHOW_CSS}`;

export const VIEW_SCRIPT = String.raw`(function(){'use strict';
var W=window,D=document,UP=W.parent!==W?W.parent:null;
var CFG=JSON.parse(D.getElementById('lb-cfg').textContent),T=CFG.words;
var RM=!!(W.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
var HOVER=!!(W.matchMedia&&matchMedia('(hover: hover) and (pointer: fine)').matches);
var BASE=location.pathname.replace(/\/+$/,'');
function $(id){return D.getElementById(id);}
var lb=$('lb'),dim=$('lbDim'),aura=$('lbAura'),flare=$('lbFlare'),frame=$('lbFrame'),tilt=$('lbTilt'),slide=$('lbSlide'),shade=$('lbShade'),mediaBox=$('lbMedia'),glare=$('lbGlare').firstChild,shine=$('lbShine'),edge=$('lbEdge'),ray=edge.firstChild,ui=$('lbUi'),dock=$('lbDock'),under=$('lbUnder'),pop=$('lbPop');
var actx=aura.firstChild.getContext('2d'),fctx=flare.firstChild.getContext('2d');
/*MSG_CORE*/
/*SHOW_CORE*/
/*BLUR_CORE*/
/*LIGHT_CORE*/
var IN={cinderellaLightboxShow:'r',cinderellaLightboxAt:'n',cinderellaLightboxClose:'t'};
function say(name,body){if(!UP)return;var m={};m[name]=body;try{UP.postMessage(m,'*');}catch(e){}}

/* The stream documents of this origin that share this page. */
function peers(){var out=[];if(!UP)return out;var list=[UP];try{for(var i=0;i<UP.frames.length;i++)list.push(UP.frames[i]);}catch(e){}
  list.forEach(function(w){try{if(w!==W&&w.location.origin===location.origin&&w.cinderellaStream&&out.indexOf(w)<0)out.push(w);}catch(e){}});return out;}
function peerOf(item){var p=peers();for(var i=0;i<p.length;i++){try{p[i].cinderellaStream.view=W;}catch(e){}}
  for(var j=0;j<p.length;j++){try{if(p[j].cinderellaStream.has(item))return p[j];}catch(e){}}return p[0]||null;}
function hush(){peers().forEach(function(w){try{w.cinderellaStream.quiet();}catch(e){}});}
W.cinderellaQuiet=function(){if(songOn){songWish=false;songStop(200);}var v=vid();if(v&&!v.paused&&!v.muted)v.pause();};

var S={active:false,gen:0,item:null,it:null,el:null,peer:null,direct:false,
  p:0,v:0,target:0,from:null,to:null,size:null,shape:{w:4,h:3},
  dx:0,dy:0,ds:1,mul:1,z:1,gx:0,gy:0,gs:1,wantShow:false,dragging:false,landed:false,ready:false,fade:false,lit:false,
  closing:false,flying:false,begun:false,muted:false,
  tx:0,ty:0,ttx:0,tty:0,last:0};
var raf=0,auraTimer=0,idleTimer=0,whereTimer=0,cache={};

function lerp(a,b,t){return a+(b-a)*t;}
function clamp(x,a,b){return x<a?a:x>b?b:x;}
function smooth(t){t=clamp(t,0,1);return t*t*(3-2*t);}
function clock(s){s=Math.max(0,Math.floor(s||0));return Math.floor(s/60)+':'+('0'+(s%60)).slice(-2);}
function vid(){return S.el&&S.el.tagName==='VIDEO'&&S.it&&S.it.kind==='video'?S.el:null;}

/* geometry */
function margins(){var w=W.innerWidth,h=W.innerHeight;return {x:w<600?10:Math.max(28,w*0.05),y:h<600?10:Math.max(24,h*0.045)};}
function fit(w,h){var vw=W.innerWidth,m=margins(),vh=W.innerHeight-band(m.y);
  var s=Math.min((vw-2*m.x)/w,(vh-2*m.y)/h,1.9);var fw=Math.max(1,Math.round(w*s)),fh=Math.max(1,Math.round(h*s));
  return {x:(vw-fw)/2,y:(vh-fh)/2,w:fw,h:fh};}
/* The row's box may be cropped to another shape (a square cover): start on a box of the
   picture's own shape that covers it, so nothing is squeezed. */
function shaped(r){var a=S.shape.w/S.shape.h,w=Math.max(1,r.w),h=Math.max(1,r.h);
  if(w/h>a)h=w/a;else w=h*a;return {x:r.x+r.w/2-w/2,y:r.y+r.h/2-h/2,w:w,h:h};}
function onScreen(r){return r.w>0&&r.h>0&&r.y+r.h>0&&r.y<W.innerHeight&&r.x+r.w>0&&r.x<W.innerWidth;}
function current(){var f=S.from,t=S.to,p=S.p;
  var k=S.ds*S.z*S.gs,w=lerp(f.w,t.w,p)*k,h=lerp(f.h,t.h,p)*k;
  var cx=lerp(f.x+f.w/2,t.x+t.w/2,p)+S.dx+S.gx,cy=lerp(f.y+f.h/2,t.y+t.h/2,p)+S.dy+S.gy;
  return {x:cx-w/2,y:cy-h/2,w:w,h:h,cx:cx,cy:cy};}

/* one frame: transform and opacity, nothing else */
function render(){
  var pc=clamp(S.p,0,1),c=current(),s=c.w/S.size.w;
  frame.style.transform='translate3d('+c.x+'px,'+c.y+'px,0) scale('+s+')';
  /* A slide of words dissolves into the post it flies back to. */
  frame.style.opacity=S.fade?pc:S.closing&&S.it&&S.it.kind==='text'?clamp(pc*2,0,1):1;walkPaint(c);
  if(!RM){var f=S.from,t=S.to;
    var vx=(t.x+t.w/2-f.x-f.w/2)*S.v,vy=(t.y+t.h/2-f.y-f.h/2)*S.v;
    var lift=Math.sin(Math.PI*pc)*(S.target?7:-5);
    var rx=clamp(-vy*0.0055,-11,11)+lift+S.tx,ry=clamp(vx*0.0055,-11,11)+S.ty;
    tilt.style.transform='perspective(1500px) rotateX('+rx.toFixed(3)+'deg) rotateY('+ry.toFixed(3)+'deg)';}
  dim.style.opacity=0.9*smooth(pc*1.3)*S.mul;
  var A=Math.max(c.w,c.h)/S.z*1.85*(0.6+0.4*S.p);
  var at='translate3d('+(c.cx-A/2)+'px,'+(c.cy-A/2)+'px,0) scale('+(A/40)+')';
  aura.style.transform=at;flare.style.transform=at;
  aura.style.opacity=Math.pow(pc,1.6)*S.mul*(1-LIGHT.share());
}
function tick(now){
  raf=0;var dt=Math.min((now-S.last)/1000,0.1);S.last=now;var busy=false;
  if(S.p!==S.target||S.v!==0){
    /* Opening: a spring that carries a little past and settles. Closing: firm, no bounce. */
    var k=S.target?125:260,c=S.target?15.5:30;
    var n=Math.max(1,Math.ceil(dt/0.004)),h=dt/n;
    for(var i=0;i<n;i++){S.v+=(-k*(S.p-S.target)-c*S.v)*h;S.p+=S.v*h;}
    var eps=S.target?0.0012:0.006;
    if(Math.abs(S.p-S.target)<eps&&Math.abs(S.v)<0.03){S.p=S.target;S.v=0;}
    busy=true;
  }
  if(!S.dragging&&(S.dx||S.dy||S.ds!==1||S.mul!==1)&&S.target===1){
    var g=1-Math.exp(-dt*16);
    S.dx+=(0-S.dx)*g;S.dy+=(0-S.dy)*g;S.ds+=(1-S.ds)*g;S.mul+=(1-S.mul)*g;
    if(Math.abs(S.dx)+Math.abs(S.dy)<0.4&&Math.abs(1-S.ds)<0.002){S.dx=S.dy=0;S.ds=1;S.mul=1;}
    busy=true;
  }
  if(S.tx!==S.ttx||S.ty!==S.tty){
    var q=1-Math.exp(-dt*(cutting()?40:9));S.tx+=(S.ttx-S.tx)*q;S.ty+=(S.tty-S.ty)*q;
    if(Math.abs(S.tx-S.ttx)+Math.abs(S.ty-S.tty)<0.01){S.tx=S.ttx;S.ty=S.tty;}
    busy=true;
  }
  if(bandLate&&!S.dragging){bandLate=false;bandSync();}
  if(glideStep(dt))busy=true;
  if(walkStep(dt))busy=true;
  render();
  /* The light lives as long as the view is open; asked for no motion it only settles. */
  if((lightFrame(dt)||!RM)&&LIGHT.on())busy=true;
  if(S.target===1&&!S.landed&&S.p>0.94)landed();
  if(S.target===0&&S.p===0){finish();return;}
  if(busy||S.dragging)kick();
}
function kick(){if(raf)return;if(!S.last||performance.now()-S.last>100)S.last=performance.now();raf=requestAnimationFrame(tick);}

/* content */
/* The colours of what stands there: for the light, and for the still glow while it has to
   stand in for it. */
function glow(source){S.lit=true;LIGHT.source(LIGHT.small(source),true);if(LIGHT.share()<1)try{actx.clearRect(0,0,40,40);actx.drawImage(source,0,0,40,40);fctx.clearRect(0,0,40,40);fctx.drawImage(source,0,0,40,40);}catch(e){}}
/* A running video's colours, a few times a second and beside the frame: made small by the
   browser before anything of it is looked at. */
function sip(v){
  if(!LIGHT.on()||!W.createImageBitmap){glow(v);return;}
  createImageBitmap(v,{resizeWidth:24,resizeHeight:24,resizeQuality:'low'}).then(function(b){if(S.el===v)LIGHT.source(LIGHT.small(b),false);b.close();},function(){});
}
function ghost(el,w,h){try{var c=D.createElement('canvas'),m=Math.min(1,1280/Math.max(w,h));
  c.width=Math.max(1,Math.round(w*m));c.height=Math.max(1,Math.round(h*m));c.getContext('2d').drawImage(el,0,0,c.width,c.height);return c;}catch(e){return null;}}
function put(el){mediaBox.appendChild(el);while(mediaBox.firstChild!==el)mediaBox.removeChild(mediaBox.firstChild);}
function reshape(w,h){if(!(w>0&&h>0))return;var same=Math.abs(w-S.shape.w)<1&&Math.abs(h-S.shape.h)<1;S.shape={w:w,h:h};dims();if(!same&&S.begun&&!S.closing)replace();}
function dims(){var d=$('lbDims');if(d&&S.exact)d.textContent=S.shape.w+' \u00d7 '+S.shape.h;if(d)d.hidden=!S.exact;}
function mark(word){var ns='http://www.w3.org/2000/svg',b=text('span','chan',''),v=D.createElementNS(ns,'svg'),p=D.createElementNS(ns,'path');
  [['viewBox','0 0 24 24'],['width','16'],['height','16'],['fill','none'],['stroke','currentColor'],['stroke-width','2'],['stroke-linejoin','round'],['stroke-linecap','round'],['aria-hidden','true']].forEach(function(a){v.setAttribute(a[0],a[1]);});
  p.setAttribute('d','${MEGAPHONE_PATH}');v.appendChild(p);b.appendChild(v);b.appendChild(D.createTextNode(word));return b;}
function text(tag,cls,value){var e=D.createElement(tag);e.className=cls;e.textContent=value;return e;}

function start(v){v.muted=S.muted;var p=v.play();if(p&&p.catch)p.catch(function(){if(S.el!==v)return;v.muted=true;var q=v.play();if(q&&q.catch)q.catch(function(){});});}
function listen(el){
  ['play','pause','ended'].forEach(function(n){el.addEventListener(n,syncPlay);});
  ['timeupdate','loadedmetadata','durationchange'].forEach(function(n){el.addEventListener(n,syncTime);});
  el.addEventListener('volumechange',syncSound);
  el.addEventListener('play',function(){if(!el.muted)hush();});
  el.addEventListener('volumechange',function(){if(!el.muted&&!el.paused)hush();});
}
function media(it,ready){
  clearInterval(auraTimer);auraTimer=0;S.hold=null;
  var el,moving=it.kind==='video'||/[?&]part=video$/.test(it.src);
  if(moving&&ready&&ready.tagName==='VIDEO'){
    /* A moving picture the slideshow has made ready. */
    el=ready;S.el=el;S.exact=true;put(el);
    var go_=function(){if(S.el!==el)return;if(it.kind==='video'){listen(el);start(el);}else{var q=el.play();if(q&&q.catch)q.catch(function(){});}};
    if(cutting())S.hold=go_;else go_();
    auraTimer=setInterval(function(){if(S.el===el&&!el.paused&&el.readyState>1)sip(el);},250);
  }else if(moving){
    el=D.createElement('video');el.playsInline=true;el.setAttribute('playsinline','');el.preload='auto';
    if(it.poster)el.poster=it.poster;
    el.setAttribute('aria-label',it.alt);
    if(it.kind==='video')listen(el);else{el.muted=true;el.loop=true;}
    auraTimer=setInterval(function(){if(S.el===el&&!el.paused&&el.readyState>1)sip(el);},250);
    el.addEventListener('loadedmetadata',function(){if(S.el!==el)return;S.exact=true;reshape(el.videoWidth,el.videoHeight);});
    el.addEventListener('loadeddata',function(){if(S.el===el&&!S.lit)glow(el);});
    /* In a cut its preview is carried through, and it is loaded once that stands. */
    S.el=el;if(ready)put(ready);else mediaBox.appendChild(el);
    el.addEventListener('loadeddata',function(){if(S.el===el)put(el);});
    /* A video starts when the picture has landed: its preview makes the flight, and the
       decoder does not start in the middle of it. */
    var run=function(){if(S.el!==el)return;el.src=it.src;if(it.kind==='video')start(el);else{var p=el.play();if(p&&p.catch)p.catch(function(){});}};
    if(cutting()||(it.kind==='video'&&S.begun&&!S.landed&&!RM))S.hold=run;else run();
  }else{
    el=ready||D.createElement('img');if(el.tagName==='IMG')el.alt=it.alt;el.draggable=false;S.el=el;
    var done=function(){if(S.el!==el)return;put(el);if(!S.lit)glow(el);S.exact=it.kind!=='text';reshape(el.naturalWidth,el.naturalHeight);};
    /* Shown only once it is decoded, so the row's picture is never replaced by nothing. */
    if(ready){done();}else{el.decoding='async';el.src=it.src;
      if(el.decode)el.decode().then(done,function(){el.addEventListener('load',done);if(el.complete&&el.naturalWidth)done();});
      else{el.addEventListener('load',done);if(el.complete&&el.naturalWidth)done();}}
  }
}
/* Text and links, and nothing read as markup. Only an address of the web becomes a link. */
function pieces(box,list){list.forEach(function(p){
  if(!p.href||!/^https?:\/\//.test(p.href)){box.appendChild(D.createTextNode(p.t));return;}
  var a=text('a','',p.t);a.href=p.href;a.title=p.href;a.target='_blank';a.rel='nofollow noopener noreferrer';box.appendChild(a);});}
function info(it){
  lb.setAttribute('aria-label',it.alt||T.title);
  lb.classList.toggle('is-video',it.kind==='video');lb.classList.remove('playing');
  $('lbFill').style.transform='scaleX(0)';$('lbClock').textContent='0:00 / 0:00';
  var t=$('lbText');t.textContent='';pieces(t,it.say);t.hidden=!it.say.length||it.kind==='text';
  var ft=$('lbFoot');ft.textContent='';it.foot.forEach(function(l){var p=D.createElement('p');pieces(p,l);ft.appendChild(p);});ft.hidden=!it.foot.length;
  var a=$('lbAuthor');a.textContent='';a.className='lb-author'+(it.bot?' bot':'');
  var av;if(it.avatar){av=D.createElement('img');av.src=it.avatar;av.alt='';av.width=40;av.height=40;}else{av=D.createElement('span');av.appendChild(D.createElement('b')).textContent=it.initial;av.setAttribute('aria-hidden','true');}
  av.className='lb-ava';if(it.channel)a.classList.add('chn');
  var who=D.createElement('span'),nm=it.link&&/^https:\/\//.test(it.link)?text('a','lb-who',it.name):text('span','lb-who',it.name);
  if(nm.tagName==='A'){nm.href=it.link;nm.target='_blank';nm.rel='nofollow noopener noreferrer';nm.title=T.openChannel;}
  who.appendChild(nm);if(it.channel)who.appendChild(mark(it.channel));else if(it.group)who.appendChild(text('span','lb-from',T.from+' '+it.group));
  var tm=text('time','lb-time',it.timeText);tm.setAttribute('datetime',it.time);who.appendChild(tm);
  a.appendChild(av);a.appendChild(who);
  var ch=$('lbChips');ch.textContent='';
  it.reactions.forEach(function(r){ch.appendChild(text('span','lb-chip react',r.r+' '+r.n));});
  if(it.cleaned){
    var b=D.createElement('button');b.type='button';b.className='lb-chip';
    var ns='http://www.w3.org/2000/svg',svg=D.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    ['M12 3l7 3v5c0 4.6-3 8.3-7 10-4-1.7-7-5.4-7-10V6z','M9 12l2.2 2.2L15.2 10'].forEach(function(d){var p=D.createElementNS(ns,'path');p.setAttribute('d',d);svg.appendChild(p);});
    b.appendChild(svg);b.appendChild(D.createTextNode(T.cleaned));
    var tip=text('span','lb-tip',T.cleanedTip);tip.setAttribute('role','tooltip');tip.id='lbTip';b.setAttribute('aria-describedby','lbTip');b.appendChild(tip);
    b.addEventListener('click',function(){b.classList.toggle('on');});
    ch.appendChild(b);
  }
  var d=text('span','lb-chip dim','');d.id='lbDims';ch.appendChild(d);
  if(it.format)ch.appendChild(text('span','lb-chip',it.format));
  dims();
  $('lbShare').hidden=!it.share;$('lbShare').setAttribute('aria-expanded','false');
  var dl=$('lbDown');dl.hidden=!it.download;if(it.download){dl.href=it.download.href;dl.setAttribute('download',it.download.name);}else{dl.removeAttribute('href');}
  sides();syncSound();showButtons();
}
function syncPlay(){var v=vid();lb.classList.toggle('playing',!!v&&!v.paused&&!v.ended);poke();}
function syncTime(){var v=vid();if(!v||!v.duration||!isFinite(v.duration))return;
  $('lbFill').style.transform='scaleX('+clamp(v.currentTime/v.duration,0,1)+')';
  $('lbClock').textContent=clock(v.currentTime)+' / '+clock(v.duration);
  $('lbBar').setAttribute('aria-valuenow',String(Math.round(100*v.currentTime/v.duration)));}
function syncSound(){var v=vid(),off=v?v.muted:S.muted,b=$('lbSound');b.classList.toggle('off',off);b.setAttribute('aria-pressed',String(!off));b.title=off?T.soundOff:T.soundOn;}

/* where it stands */
function place(){
  var z=fit(S.shape.w,S.shape.h),vh=W.innerHeight-band(margins().y);
  frame.style.width=z.w+'px';frame.style.height=z.h+'px';
  /* On the picture by default. Underneath when it would cover too much and there is room. */
  ui.appendChild(dock);var below=false;
  if(S.it&&dock.offsetHeight>z.h*0.4){
    under.appendChild(dock);var uh=under.offsetHeight,my=margins().y;
    if(z.h+uh<=vh-2*my){below=true;z.y=(vh-z.h-uh)/2;}else ui.appendChild(dock);
  }
  lb.classList.toggle('below',below);
  var dg=Math.ceil(Math.sqrt(z.w*z.w+z.h*z.h))+8;
  ray.style.width=ray.style.height=dg+'px';ray.style.left=((z.w-dg)/2)+'px';ray.style.top=((z.h-dg)/2)+'px';
  S.size=z;S.to={x:z.x,y:z.y,w:z.w,h:z.h};
}
/* The picture's place changed while it is on its way or open: carry the difference as an
   offset that eases out, so it never jumps. */
function replace(){var a=current();glide=null;S.gx=S.gy=0;S.gs=1;place();if(S.fade&&S.direct)S.from=shrunk(S.to);var b=current();
  if(S.target===1&&!RM){S.dx+=a.cx-b.cx;S.dy+=a.cy-b.cy;if(b.w>0)S.ds*=a.w/b.w;}render();kick();}
function shrunk(c){return {x:c.x+c.w*0.06,y:c.y+c.h*0.06,w:c.w*0.88,h:c.h*0.88};}
function colours(){var p=S.peer;if(!p)return;try{
  var root=D.documentElement.style,b=p.getComputedStyle(p.document.body),h=p.getComputedStyle(p.document.documentElement);
  var clear=/^(transparent|rgba\(.*,\s*0\))$/,bg=clear.test(b.backgroundColor)?h.backgroundColor:b.backgroundColor;
  if(bg&&!clear.test(bg))root.setProperty('--bg',bg);
  if(b.color)root.setProperty('--fg',b.color);
  var ac=h.getPropertyValue('--accent').trim();if(ac)root.setProperty('--accent',ac);
}catch(e){}}

/* open */
function query(){var q='lang='+CFG.lang;try{var u=new URLSearchParams(S.peer.location.search);
  ['type','since','until','q','sort'].forEach(function(k){var v=u.get(k);if(v)q+='&'+k+'='+encodeURIComponent(v);});u.getAll('src').forEach(function(v){q+='&src='+encodeURIComponent(v);});}catch(e){}return q;}
function load(item){if(cache[item])return cache[item];
  var p=fetch(BASE+'/view/'+item+'?'+query(),{credentials:'omit',headers:{accept:'application/json'}}).then(function(r){if(!r.ok)throw new Error('gone');return r.json();});
  cache[item]=p;p.catch(function(){if(cache[item]===p)delete cache[item];});return p;}
function decoded(it,ms){return new Promise(function(done){
  if(it.kind==='video'||/[?&]part=video$/.test(it.src)){done(null);return;}
  var im=new Image(),over=false,end=function(v){if(over)return;over=true;done(v);};
  im.decoding='async';im.src=it.src;setTimeout(function(){end(null);},ms);
  if(im.decode)im.decode().then(function(){end(im);},function(){end(null);});else{im.onload=function(){end(im);};im.onerror=function(){end(null);};}
});}
function begin(rect){
  S.begun=true;place();
  if(rect&&onScreen(rect)){S.from=shaped(rect);S.fade=false;}else{S.from=shrunk(S.to);S.fade=true;}
  S.p=0;S.v=RM||S.fade?0:1.2;S.target=1;if(RM){S.p=1;S.v=0;}
  render();S.last=0;kick();
  var gen=S.gen,item=S.item;
  requestAnimationFrame(function(){requestAnimationFrame(function(){if(S.gen===gen&&S.active)say('cinderellaLightboxShown',{item:item});});});
}
/* Words read whole: no flight and no picture, only the post's own words, as its card holds
   them, on a sheet that scrolls. What the card does not show is not asked for. */
var sheet=$('lbRead'),readFrom=null;
function readShow(item){
  S.reading=true;var gen=S.gen;
  lb.classList.remove('ready','idle','dragging','below','is-video','playing');
  frame.hidden=true;under.hidden=true;sheet.hidden=false;sheet.textContent='';dim.style.opacity='.95';
  var close_=text('button','lb-btn lb-read-close','\u00d7');close_.type='button';close_.setAttribute('aria-label',T.close);close_.addEventListener('click',close);
  var card=D.createElement('article');card.className='lb-read-card';sheet.appendChild(close_);sheet.appendChild(card);
  lb.setAttribute('aria-label',T.title);if(D.hasFocus())try{close_.focus({preventScroll:true});}catch(e){}
  say('cinderellaLightboxShown',{item:item});
  var look='';try{if(new URLSearchParams(S.peer.location.search).get('look')==='new')look='&look=new';}catch(e){}
  fetch(BASE+'/card/'+item.slice(1)+'?view=frame&lang='+CFG.lang+look,{credentials:'omit',cache:'no-store'}).then(function(r){if(!r.ok)throw new Error('gone');return r.json();}).then(function(d){
    if(S.gen!==gen||!S.reading)return;var t=D.createElement('template');t.innerHTML=d.html||'';
    Array.prototype.forEach.call(t.content.querySelectorAll('li.item .turn>.st-m,li.item .st-ch.own'),function(part){
      var body=part.querySelector('.body');if(!body)return;
      var box_=D.createElement('section');box_.className='lb-read-part';
      var who=D.createElement('p');who.className='lb-read-who';
      var name=part.querySelector('.who')||part.querySelector('h3'),time=part.querySelector('time');
      if(name)who.appendChild(text('b','',name.textContent));if(time)who.appendChild(text('time','',time.textContent));
      var words=D.createElement('p');words.className='body';words.innerHTML=body.innerHTML;
      Array.prototype.forEach.call(words.querySelectorAll('a'),function(a){a.target='_blank';a.rel='nofollow noopener noreferrer';});
      box_.appendChild(who);box_.appendChild(words);card.appendChild(box_);
    });
    if(!card.firstChild)close();
  }).catch(function(){if(S.gen===gen&&S.reading)close();});
}
function readClose(){
  var item=S.item;say('cinderellaLightboxClosing',{item:item});
  S.reading=false;S.active=false;S.gen++;sheet.hidden=true;sheet.textContent='';dim.style.opacity='';frame.hidden=false;under.hidden=false;lb.hidden=true;
  say('cinderellaLightboxClosed',{item:item});
}
function show(item,rect,direct){
  if(S.active)return;
  S.z=S.gs=1;S.gx=S.gy=0;S.lit=false;
  S.active=true;S.gen++;var gen=S.gen;
  S.item=item;S.it=null;S.el=null;S.direct=!!direct;S.peer=direct?null:peerOf(item);
  S.wantShow=false;try{S.wantShow=!!S.peer&&S.peer.cinderellaStream.takeShow(item)===true;}catch(e){}
  S.dx=S.dy=0;S.ds=1;S.mul=1;S.tx=S.ty=S.ttx=S.tty=0;
  S.landed=S.ready=S.fade=S.closing=S.flying=S.begun=S.exact=false;
  colours();
  var read=false;try{read=!!S.peer&&S.peer.cinderellaStream.takeRead(item)===true;}catch(e){}
  if(read){lb.hidden=false;readShow(item);return;}
  lb.classList.remove('ready','idle','dragging','below','is-video','playing');
  mediaBox.textContent='';$('lbText').textContent='';$('lbFoot').textContent='';$('lbAuthor').textContent='';$('lbChips').textContent='';
  ['lbShare','lbDown','lbPrev','lbNext'].forEach(function(id){$(id).hidden=true;});closePop();
  lb.hidden=false;if(D.hasFocus())try{lb.focus({preventScroll:true});}catch(e){}
  var row=null;try{row=S.peer&&S.peer.cinderellaStream.picture(item);}catch(e){}
  if(row&&row.w>0&&row.h>0){
    S.shape={w:row.w,h:row.h};
    if(row.el){var g=ghost(row.el,row.w,row.h);if(g){mediaBox.appendChild(g);glow(row.el);}}
    begin(rect);
  }
  load(item).then(function(it){
    if(S.gen!==gen||!S.active)return;
    if(S.begun){fill(it,null);return;}
    /* No row to start from: wait for the picture itself, but not for long. */
    S.shape={w:it.w,h:it.h};
    decoded(it,700).then(function(im){if(S.gen!==gen||!S.active||S.closing)return;S.it=it;info(it);begin(rect);fill(it,im);});
  },function(){if(S.gen!==gen||!S.active)return;if(S.begun)close();else giveUp();});
}
function fill(it,ready,snap){S.it=it;info(it);media(it,ready);if(snap){place();S.dx=S.dy=0;S.ds=1;S.mul=1;render();}else if(S.begun&&!S.closing)replace();ready2();}
function giveUp(){var item=S.item;lb.hidden=true;S.active=false;cache={};say('cinderellaLightboxClosing',{item:item});say('cinderellaLightboxClosed',{item:item});}
function landed(){
  S.landed=true;if(S.hold){var held=S.hold;S.hold=null;held();}
  if(!RM){
    /* The light comes on: the glow flares, a line of light runs once round the edge, the glass catches it. */
    LIGHT.flare();if(LIGHT.share()<1)flare.animate([{opacity:1-LIGHT.share()},{opacity:0}],{duration:900,easing:'cubic-bezier(.2,.7,.2,1)'});
    edge.animate([{opacity:1},{opacity:1,offset:0.8},{opacity:0}],{duration:1150,easing:'cubic-bezier(.3,0,.2,1)'});
    ray.animate([{transform:'rotate(-40deg)'},{transform:'rotate(250deg)',offset:0.8},{transform:'rotate(320deg)'}],{duration:1150,easing:'cubic-bezier(.3,0,.2,1)'});
    shine.animate([{opacity:1,transform:'translateX(-27%)'},{opacity:1,transform:'translateX(27%)'}],{duration:950,easing:'cubic-bezier(.3,.1,.2,1)'});
  }
  ready2();
}
function ready2(){if(S.ready||!S.landed||!S.it||S.closing)return;S.ready=true;lb.classList.add('ready');
  poke();walkStart();if(S.wantShow){S.wantShow=false;startShow();}}

/* close */
function close(){
  if(!S.active||S.closing)return;
  if(S.reading){readClose();return;}
  if(!S.begun){S.gen++;giveUp();return;}
  /* Out of the browser's full screen first, so that the way back has the page to land on. */
  if(D.fullscreenElement&&!S.leaving){S.leaving=true;var on=function(){requestAnimationFrame(function(){S.leaving=false;close();});};D.exitFullscreen().then(on,on);return;}
  if(S.leaving)return;
  walkEnd();S.closing=true;S.ready=false;S.ttx=S.tty=0;
  lb.classList.remove('ready','idle','dragging');closePop();clearTimeout(idleTimer);
  if(S.direct||!UP){back(null);return;}
  say('cinderellaLightboxWhere',{item:S.item});
  whereTimer=setTimeout(function(){back(null);},120);
}
function back(rect){
  if(!S.closing||S.flying)return;S.flying=true;clearTimeout(whereTimer);
  var c=current();
  /* A pull has moved and shrunk the picture: start the way back from where it is now. */
  if(S.dx||S.dy||S.ds!==1){if(S.p>0.98){S.to={x:c.x,y:c.y,w:c.w,h:c.h};S.p=1;S.v=0;}S.dx=S.dy=0;S.ds=1;}
  if(rect&&onScreen(rect)){S.from=shaped(rect);S.fade=false;}else{S.from=shrunk(c);S.fade=true;}
  S.target=0;say('cinderellaLightboxClosing',{item:S.item});
  if(RM){S.p=0;S.v=0;}
  kick();
}
function finish(){
  var item=S.item,direct=S.direct;
  lb.hidden=true;LIGHT.rest();clearInterval(auraTimer);auraTimer=0;clearTimeout(idleTimer);
  var v=S.el;if(v&&v.tagName==='VIDEO'){try{v.pause();v.removeAttribute('src');v.load();}catch(e){}}
  mediaBox.textContent='';lb.classList.remove('ready','idle','dragging','below','is-video','playing');
  S.active=false;S.closing=false;S.flying=false;S.el=null;S.it=null;S.hold=null;S.gen++;cache={};
  say('cinderellaLightboxClosed',{item:item});
  if(direct&&!UP)location.replace(BASE);
}

/* Previous and next: one more press for the walk. */
function go(d){if(!S.ready||!S.it||!C||(d<0&&showOn()&&!S.it.prev&&!cutting()))return;C.core.go(d);poke();kick();}

/* the share panel is the stream's own, for this post */
function closePop(){if(pop.hidden)return;pop.hidden=true;pop.textContent='';$('lbShare').setAttribute('aria-expanded','false');}
function openPop(){
  if(!S.it||!S.it.share)return;
  var box=D.createElement('div');box.innerHTML=S.it.share;var panel=box.querySelector('.share-panel');if(!panel)return;
  pop.textContent='';pop.appendChild(panel);pop.hidden=false;$('lbShare').setAttribute('aria-expanded','true');
  var c=pop.querySelector('.share-close');if(c)try{c.focus({preventScroll:true});}catch(e){}
}
pop.addEventListener('click',function(e){
  var t=e.target;if(!t||!t.closest)return;
  if(t.closest('.share-close')){closePop();try{$('lbShare').focus({preventScroll:true});}catch(_){}return;}
  var b=t.closest('.share-copy');if(!b)return;e.preventDefault();
  var url=b.getAttribute('data-url');if(!url)return;
  var ok=function(){b.classList.add('copied');setTimeout(function(){b.classList.remove('copied');},1600);};
  var select=function(){var s=pop.querySelector('.share-address>span');if(!s)return;var r=D.createRange();r.selectNodeContents(s);var sel=W.getSelection();sel.removeAllRanges();sel.addRange(r);};
  try{navigator.clipboard.writeText(url).then(ok,select);}catch(_){select();}
});

/*SHOW_VIEW*/

/* controls */
dim.addEventListener('click',function(){if(!pop.hidden){closePop();return;}close();});
$('lbClose').addEventListener('click',close);
$('lbPrev').addEventListener('click',function(){go(-1);});
$('lbNext').addEventListener('click',function(){go(1);});
$('lbShare').addEventListener('click',function(){if(pop.hidden)openPop();else closePop();});
$('lbPlay').addEventListener('click',function(){var v=vid();if(!v)return;if(v.paused||v.ended){var p=v.play();if(p&&p.catch)p.catch(function(){});}else v.pause();});
$('lbSound').addEventListener('click',function(){var v=vid();S.muted=v?!v.muted:!S.muted;if(v)v.muted=S.muted;syncSound();});
(function(){var bar=$('lbBar'),on=false;
  function seek(e){var v=vid();if(!v||!v.duration||!isFinite(v.duration))return;var r=bar.getBoundingClientRect();v.currentTime=clamp((e.clientX-r.left)/r.width,0,1)*v.duration;syncTime();}
  bar.addEventListener('pointerdown',function(e){on=true;try{bar.setPointerCapture(e.pointerId);}catch(_){}seek(e);});
  bar.addEventListener('pointermove',function(e){if(on)seek(e);});
  bar.addEventListener('pointerup',function(){on=false;});bar.addEventListener('pointercancel',function(){on=false;});
  bar.addEventListener('keydown',function(e){var v=vid();if(!v||!v.duration)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){v.currentTime=clamp(v.currentTime+(e.key==='ArrowRight'?2:-2),0,v.duration);e.stopPropagation();e.preventDefault();}});
})();

/* A press while it is on its way back turns it round: it flies to the centre again and stays. */
var swallow=false;
function turn(){place();S.closing=false;S.flying=false;S.landed=false;S.target=1;clearTimeout(whereTimer);kick();}
lb.addEventListener('pointerdown',function(e){
  swallow=false;
  if(e.button!==0||RM||!S.active||!S.closing||!S.flying||S.target!==0||S.p<=0)return;
  e.stopPropagation();swallow=true;turn();
},true);
lb.addEventListener('click',function(e){if(!swallow)return;swallow=false;e.stopPropagation();e.preventDefault();},true);

/* The object itself: one more click closes it, a pull downwards throws it back. */
var P=null;
frame.addEventListener('pointerdown',function(e){
  if(e.button!==0||!S.active||S.target!==1||S.closing||!S.begun)return;
  if(e.target.closest('.lb-btn, button.lb-chip, .lb-video'))return;
  P={id:e.pointerId,x:e.clientX,y:e.clientY,mode:null,type:e.pointerType,lx:e.clientX,ly:e.clientY,lt:performance.now(),vx:0,vy:0};
  try{frame.setPointerCapture(e.pointerId);}catch(_){}
});
frame.addEventListener('pointermove',function(e){
  if(!P||e.pointerId!==P.id)return;
  var dx=e.clientX-P.x,dy=e.clientY-P.y,now=performance.now();
  if(now>P.lt){P.vx=(e.clientX-P.lx)/(now-P.lt);P.vy=(e.clientY-P.ly)/(now-P.lt);}
  P.lx=e.clientX;P.ly=e.clientY;P.lt=now;
  if(!P.mode&&S.ready&&!RM){
    if(Math.abs(dy)>8&&Math.abs(dy)>=Math.abs(dx))P.mode='v';
    else if(Math.abs(dx)>8)P.mode=P.type==='mouse'?'x':'h';
  }
  if(P.mode==='v'){
    S.dragging=true;lb.classList.add('dragging');closePop();
    S.dx=dx*0.7;S.dy=dy;
    S.ds=1-Math.min(Math.abs(dy)/W.innerHeight,0.4)*0.85;
    S.mul=1-clamp(Math.abs(dy)/(W.innerHeight*0.55),0,0.82);
    S.ttx=S.tty=0;kick();
  }else if(P.mode==='h'){
    S.dragging=true;lb.classList.add('dragging');S.dx=dx;S.dy=0;kick();
  }
});
function release(e){
  if(!P||e.pointerId!==P.id)return;
  var dx=e.clientX-P.x,dy=e.clientY-P.y,mode=P.mode,vy=P.vy,vx=P.vx;
  P=null;S.dragging=false;lb.classList.remove('dragging');
  if(e.type==='pointercancel'){kick();return;}
  if(!mode){if(Math.sqrt(dx*dx+dy*dy)<7){if(!pop.hidden)closePop();else close();}return;}
  if(mode==='v'){if(dy>90||vy>0.55)close();else kick();return;}
  if(mode==='h'){if(Math.abs(dx)>56||Math.abs(vx)>0.5)go(dx<0?1:-1);kick();}
}
frame.addEventListener('pointerup',release);
frame.addEventListener('pointercancel',release);

/* a quiet interface, and a little depth under the mouse */
function poke(){
  lb.classList.remove('idle');clearTimeout(idleTimer);
  bandSync();if(!HOVER||!S.ready)return;
  idleTimer=setTimeout(function(){if(!S.ready||S.dragging||!pop.hidden)return;
    if(showOn()){if(BAR.busy())poke();else{lb.classList.add('idle');bandSync();}return;}
    var v=vid();if(v&&(v.paused||v.ended))return;lb.classList.add('idle');},showOn()?2000:3400);
}
lb.addEventListener('pointermove',function(e){
  LIGHT.point(e.clientX/W.innerWidth,e.clientY/W.innerHeight);poke();
  if(e.pointerType==='touch'||!S.ready||S.dragging)return;
  if(onPicture(e.clientX,e.clientY)||(showOn()&&BAR.busy()))comeBack();
  else{if(S.ttx||S.tty){S.ttx=S.tty=0;kick();}goAway();return;}
  if(!HOVER||RM||P||cutting())return;
  var t=S.to,nx=clamp((e.clientX-(t.x+t.w/2))/(t.w/2),-1.3,1.3),ny=clamp((e.clientY-(t.y+t.h/2))/(t.h/2),-1.3,1.3);
  S.ttx=-ny*2.4;S.tty=nx*3;
  glare.style.transform='translate3d('+((0.5+nx*0.38)*t.w)+'px,'+((0.5+ny*0.38)*t.h)+'px,0)';
  kick();
});
lb.addEventListener('pointerleave',function(){S.ttx=S.tty=0;goAway();if(S.active&&S.begun)kick();});
/* The picture answers the mouse only while the mouse is on it. Beside it the picture stands
   straight, and in the show the controls leave and the picture takes the middle again. The way
   from the picture down to the instrument, and the instrument itself, count as on it. */
var awayTimer=0;
function onPicture(x,y){
  var c=current(),m=28;if(x>=c.x-m&&x<=c.x+c.w+m&&y>=c.y-m&&y<=c.y+c.h+m)return true;
  if(lb.classList.contains('below')){var u=under.getBoundingClientRect();if(inside({l:u.left-m,t:u.top-m,r:u.right+m,b:u.bottom+m},x,y))return true;}
  if(!showOn()||!bandUp)return false;var b=BAR.el.getBoundingClientRect();
  return x>=Math.min(b.left,c.x)-m&&x<=Math.max(b.right,c.x+c.w)+m&&y>=c.y+c.h;
}
function comeBack(){clearTimeout(awayTimer);awayTimer=0;if(lb.classList.contains('away')){lb.classList.remove('away');bandSync();}}
function goAway(){
  if(!showOn()||!HOVER||awayTimer||lb.classList.contains('away'))return;
  /* The instrument is seen once, whatever the mouse does. */
  awayTimer=setTimeout(function(){awayTimer=0;if(showOn()&&!BAR.busy()&&!S.dragging){lb.classList.add('away');bandSync();}},Math.max(350,C.least-performance.now()));
}
D.addEventListener('focusin',poke);
/* The keys. Returns whether the key was one of the view's. */
function key(k,shift,onControl){
  if(!S.active)return false;comeBack();poke();
  if(k==='Escape'){if(!pop.hidden){closePop();try{$('lbShare').focus({preventScroll:true});}catch(_){}}else close();return true;}
  if(k==='ArrowRight'){go(1);return true;}
  if(k==='ArrowLeft'){go(-1);return true;}
  if(k===' '&&showOn()){if(onControl)return false;pauseShow(!C.core.state.paused);return true;}
  if((k==='ArrowUp'||k==='ArrowDown')&&showOn()){songTo(songPos+(k==='ArrowUp'?5:-5));return true;}
  if(k===' '){if(!vid()||onControl)return false;$('lbPlay').click();return true;}
  if(k==='Tab'){
    var scope=pop.hidden?lb:pop;
    var f=Array.prototype.filter.call(scope.querySelectorAll('button,a[href],[tabindex="0"]'),function(n){return n.offsetParent!==null;});
    if(f.length){var at=f.indexOf(D.activeElement);try{f[(at+(shift?-1:1)+f.length)%f.length].focus({preventScroll:true});}catch(_){}}
    return true;
  }
  return false;
}
D.addEventListener('keydown',function(e){if(key(e.key,e.shiftKey,!!(e.target.closest&&e.target.closest('button,a'))))e.preventDefault();});
/* A browser may leave the keyboard in the stream's document on the first opening: that
   document hands the view's keys over directly. Same origin only, so nobody else can call it. */
W.cinderellaViewKey=function(k,shift){if(typeof k!=='string')return false;if(k==='Tab'){try{W.focus();}catch(_){}}return key(k,!!shift,false);};
function intoView(){if(!S.active||(D.activeElement&&D.activeElement!==D.body&&lb.contains(D.activeElement)))return;
  try{lb.focus({preventScroll:true});}catch(e){}}
W.addEventListener('focus',intoView);
W.addEventListener('resize',function(){BAR.measure();if(!S.active||!S.begun||S.closing)return;glide=null;S.gx=S.gy=0;S.gs=1;place();if(capUp)capFit();if(S.fade)S.from=shrunk(S.to);render();});

W.addEventListener('message',function(e){
  if(!UP||e.source!==UP)return;
  var m=read(e.data,IN);if(!m)return;
  if(m.name==='cinderellaLightboxShow')show(m.item,m.rect,false);
  else if(m.name==='cinderellaLightboxAt'){if(S.closing&&!S.flying&&m.item===S.item)back(m.rect);}
  else close();
});
peers().forEach(function(w){try{w.cinderellaStream.view=W;}catch(e){}});
say('cinderellaLightboxReady',true);
if(CFG.direct){cache[CFG.direct.item]=Promise.resolve(CFG.direct);show(CFG.direct.item,null,true);}
})();`.replace('/*MSG_CORE*/', () => MSG_CORE)
  .replace('/*SHOW_CORE*/', () => SHOW_CORE)
  .replace('/*BLUR_CORE*/', () => BLUR_CORE)
  .replace('/*LIGHT_CORE*/', () => LIGHT_CORE)
  .replace('/*SHOW_VIEW*/', () => SHOW_VIEW);

/** What the stream's pages add to their own styles for the full view. */
export const OPENER_CSS = `.lb-view{position:fixed;left:0;top:0;width:100%;height:100%;margin:0;padding:0;border:0;background:transparent;visibility:hidden;pointer-events:none;z-index:2147483000}
.lb-view.on{visibility:visible;pointer-events:auto}
.item .lb-away{visibility:hidden}
.item [data-view]{cursor:zoom-in}
.item .mbox .vplay{position:absolute;inset:0;z-index:1;width:100%;height:100%;margin:0;padding:0;border:0;background:transparent;cursor:pointer}
.item .mbox .vplay:focus-visible{outline:2px solid var(--accent);outline-offset:-4px}
.item .mbox .vplay:hover .video-play-icon,.item .mbox .vplay:focus-visible .video-play-icon{background:var(--accent)}`;

/**
 * The stream's half. It sends 1 to 3, answers 4 to 7, and where no host answers it plays
 * the host for itself: unframed over the whole window, framed over the part of the frame
 * that is on screen.
 */
export const OPENER_SCRIPT = String.raw`(function(){'use strict';
var W=window,D=document,UP=W.parent!==W?W.parent:null;
var RM=!!(W.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
var DE=/[?&]lang=de(&|$)/.test(location.search);
/*MSG_CORE*/
/* 'ask': framed, no answer seen yet. 'host': a host answered. 'self': unframed, this document
   is its own host. 'band': framed and nobody answered, the view opens inside this frame. */
var mode=UP?'ask':'self';
var pending=null,timer=0,warmed=false,openTok=null;
var L={frame:null,ready:false,queue:null,on:false,top:0,height:0,lock:null};
function say(m){if(!UP)return;try{UP.postMessage(m,'*');}catch(e){}}
function opener(t){return t&&t.closest?t.closest('[data-view]'):null;}
/* A post of words opens nothing by itself, but the slideshow comes past it: its words are what
   stands for it in the row. */
function byToken(t){if(!isTok(t))return null;var all=D.querySelectorAll('[data-view="'+t+'"]:not([data-read])'),el=null;/* A post can stand on the page twice: the one that is seen counts. */
  for(var i=0;i<all.length&&!el;i++)if(all[i].getClientRects().length)el=all[i];el=el||all[0];if(el)return el;
  var m=/^m([0-9]+)$/.exec(t);return m?D.querySelector('#msg-'+m[1]+' .own .body')||D.querySelector('#msg-'+m[1]+' .body'):null;}
function pic(el){var b=el.closest('.fan .p')||el.closest('.love')||el.closest('.mbox');if(b)return b;return el.tagName==='A'?(el.querySelector('img')||el):el;}
function rectOf(el){var r=pic(el).getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height};}
function rowVideo(el){var b=el.closest('.mbox');return b?b.querySelector('video[data-view]:not(.gif-video)'):null;}

/* A video shows its preview with the play mark; the press opens the full view. */
function upgrade(){
  if(mode!=='band')Array.prototype.forEach.call(D.querySelectorAll('.mbox>video[data-view]:not(.gif-video)'),function(v){
    if(v.lbUp)return;v.lbUp=true;v.removeAttribute('controls');v.setAttribute('tabindex','-1');
    var b=D.createElement('button');b.type='button';b.className='vplay';b.setAttribute('data-view',v.getAttribute('data-view'));
    b.setAttribute('aria-label',DE?'Video abspielen':'Play video');
    var i=D.createElement('span');i.className='video-play-icon';i.setAttribute('aria-hidden','true');b.appendChild(i);v.parentNode.appendChild(b);
  });
  Array.prototype.forEach.call(D.querySelectorAll('video.gif-video[data-view],img.song-cover[data-view]'),function(g){
    if(g.lbUp)return;g.lbUp=true;g.setAttribute('tabindex','0');g.setAttribute('role','button');});
}
/* No full view for videos here: they play in the row, as before. */
function downgrade(){Array.prototype.forEach.call(D.querySelectorAll('.mbox>button.vplay'),function(b){
  var v=b.parentNode.querySelector('video');if(v){v.setAttribute('controls','');v.removeAttribute('tabindex');v.lbUp=false;}b.parentNode.removeChild(b);});}

function unhide(){Array.prototype.forEach.call(D.querySelectorAll('.lb-away'),function(n){n.classList.remove('lb-away');});}
function shown(t){unhide();openTok=t;if(reading===t)return;var el=byToken(t);if(el)pic(el).classList.add('lb-away');openTok=t;}
function where(t){var el=byToken(t);if(!el)return null;var r=pic(el).getBoundingClientRect();
  return r.width>0&&r.height>0?{x:r.left,y:r.top,w:r.width,h:r.height}:null;}
function closed(t){
  unhide();openTok=null;SHOW=null;
  if(reading===t){reading=null;var more=D.querySelector('[data-read][data-view="'+t+'"]');if(more)try{more.focus({preventScroll:true});}catch(e){}return;}
  var el=byToken(t);if(!el){var s=D.querySelector('.show-start');if(s)try{s.focus({preventScroll:true});}catch(e){}return;}var p=pic(el);
  if(!RM&&p.animate)p.animate([{filter:'brightness(1.45)',transform:'scale(1.015)'},{filter:'brightness(1)',transform:'scale(1)'}],{duration:420,easing:'cubic-bezier(.2,.8,.2,1)'});
  var b=el.closest('.mbox'),f=(b&&b.querySelector('button.vplay'))||(el.hasAttribute('data-view')?el:D.querySelector('.show-start')||el);try{f.focus({preventScroll:true});}catch(e){}
}

/* this document as its own host */
function base(){var m=/^(.*\/embed\/[^\/]+)/.exec(location.pathname);return m?m[1]:location.pathname.replace(/\/+$/,'');}
function ensure(){
  if(L.frame)return;var f=D.createElement('iframe');f.className='lb-view';f.setAttribute('title',DE?'Vollansicht':'Full view');
  f.setAttribute('allow','autoplay; clipboard-write; fullscreen');f.setAttribute('tabindex','-1');
  f.src=base()+'?view=lightbox'+(DE?'&lang=de':'');D.body.appendChild(f);L.frame=f;
}
function post(m){if(!L.frame)return;if(!L.ready){L.queue=m;return;}try{L.frame.contentWindow.postMessage(m,location.origin);}catch(e){}}
function band(cb){
  var done=false,fin=function(top,h){if(done)return;done=true;cb(top,h);};
  var whole=function(){fin(0,Math.min(W.innerHeight,900));};
  if(!W.IntersectionObserver){whole();return;}
  /* The part of this frame that is on the visitor's screen. */
  var io=new IntersectionObserver(function(es){var r=es[es.length-1].intersectionRect;io.disconnect();if(r&&r.height>80)fin(r.top,r.height);else whole();});
  io.observe(D.documentElement);setTimeout(whole,300);
}
function localOpen(t,r){
  ensure();openTok=t;
  var go=function(top,h){
    var f=L.frame;L.top=top;L.height=h;
    if(mode==='band'){f.style.top=top+'px';f.style.height=h+'px';}
    else{var root=D.documentElement;L.lock={o:root.style.overflow,p:D.body.style.paddingRight};var sw=W.innerWidth-root.clientWidth;root.style.overflow='hidden';if(sw>0)D.body.style.paddingRight=sw+'px';}
    f.classList.add('on');L.on=true;try{f.focus({preventScroll:true});}catch(e){}
    post({cinderellaLightboxShow:{item:t,rect:{x:r.x,y:r.y-top,w:r.w,h:r.h}}});
  };
  if(mode==='band')band(go);else go(0,W.innerHeight);
}
function localHide(){if(!L.frame)return;L.frame.classList.remove('on');L.on=false;
  if(L.lock){D.documentElement.style.overflow=L.lock.o;D.body.style.paddingRight=L.lock.p;L.lock=null;}}
function localWhere(t){
  var el=byToken(t);
  if(el&&mode==='self'){var r0=pic(el).getBoundingClientRect();
    if(r0.bottom<24||r0.top>W.innerHeight-24)W.scrollTo(0,Math.max(0,W.pageYOffset+r0.top+r0.height/2-W.innerHeight/2));}
  var r=where(t);
  if(r&&mode==='band'){if(r.y+r.h<L.top+24||r.y>L.top+L.height-24)r=null;else r.y-=L.top;}
  post({cinderellaLightboxAt:{item:t,rect:r}});
}

function warm(){if(warmed)return;warmed=true;if(mode==='ask'||mode==='host')say({cinderellaEmbedLightboxWarm:true});else ensure();}
function fallback(p){
  /* Found before the play marks go: the press was on one of them. */
  var v=p.el?rowVideo(p.el):null;
  mode='band';downgrade();
  if(v){var q=v.play();if(q&&q.catch)q.catch(function(){});try{v.focus({preventScroll:true});}catch(e){}return;}
  localOpen(p.t,p.r);
}
function ask(el){openAt(el.getAttribute('data-view'),el,rectOf(el));}
function openAt(t,el,r){
  if(!isTok(t)||openTok||pending)return;SHOW=el&&el.classList.contains('show-start')?t:null;
  READ=el&&el.hasAttribute('data-read')?t:null;reading=READ;
  if(mode==='self'||mode==='band'){localOpen(t,r);return;}
  pending={t:t,el:SHOW?null:el,r:r};say({cinderellaEmbedLightbox:{item:t,rect:r}});
  /* A host that does not answer within 400 ms is not one. */
  timer=setTimeout(function(){var p=pending;pending=null;if(p)fallback(p);},400);
}

/* The slideshow's button (CCB-S6-027): the newest picture opens the ordinary way, from its
   own row where that row is on the page and from the button where it is not. That this
   opening is a show the view asks here directly; no message says it. */
var SHOW=null,starting=false,READ=null,reading=null;
function starter(t){return t&&t.closest?t.closest('.show-start'):null;}
function firstPicture(){var q='lang='+(DE?'de':'en');try{var u=new URLSearchParams(location.search);['type','since','until','q','sort'].forEach(function(k){var v=u.get(k);if(v)q+='&'+k+'='+encodeURIComponent(v);});u.getAll('src').forEach(function(v){q+='&src='+encodeURIComponent(v);});}catch(e){}
  return fetch(base()+'/slideshow?'+q,{credentials:'omit',cache:'no-store'}).then(function(r){if(!r.ok)throw new Error('gone');return r.json();}).then(function(d){return isTok(d.first)?d.first:null;});}
function offer(){var b=D.querySelector('.show-start');if(b)firstPicture().then(function(t){b.setAttribute('data-on',t?'1':'0');},function(){});}
function startFrom(b){
  if(starting||openTok||pending)return;starting=true;warm();
  firstPicture().then(function(t){starting=false;if(!t){b.setAttribute('data-on','0');return;}var el=byToken(t);openAt(t,b,rectOf(el||b));},function(){starting=false;});
}
D.addEventListener('cinderella:filtered',offer);
D.addEventListener('cinderella:changed',offer);
D.addEventListener('pointerdown',function(e){if(opener(e.target)||starter(e.target))warm();},true);
D.addEventListener('click',function(e){
  var go=starter(e.target);if(go){startFrom(go);return;}
  var el=opener(e.target);if(!el||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  if(mode==='band'&&rowVideo(el))return;
  e.preventDefault();warm();ask(el);
});
D.addEventListener('keydown',function(e){
  var t=e.target;
  if((e.key==='Enter'||e.key===' ')&&t&&t.getAttribute&&t.getAttribute('role')==='button'&&t.hasAttribute('data-view')){e.preventDefault();warm();ask(t);return;}
  /* While the view is open the keyboard may still be here: its keys go to it directly. */
  if(openTok&&(e.key==='Escape'||e.key==='ArrowLeft'||e.key==='ArrowRight'||e.key==='ArrowUp'||e.key==='ArrowDown'||e.key===' '||e.key==='Tab')){
    var v=L.on?L.frame.contentWindow:W.cinderellaStream.view;
    try{if(v&&v.cinderellaViewKey&&v.cinderellaViewKey(e.key,e.shiftKey))e.preventDefault();}catch(_){}
  }
});
/* One sound at a time across both documents: a sound starting here silences the view. */
D.addEventListener('play',function(e){
  var t=e.target;if(!t||t.muted||(t.classList&&t.classList.contains('gif-video')))return;
  var v=W.cinderellaStream.view||(L.frame&&L.frame.contentWindow);try{if(v&&v.cinderellaQuiet)v.cinderellaQuiet();}catch(_){}
},true);

var FROM_HOST={cinderellaEmbedLightboxOpened:'t',cinderellaEmbedLightboxShown:'i',cinderellaEmbedLightboxWhere:'i',cinderellaEmbedLightboxClosed:'i'};
var FROM_VIEW={cinderellaLightboxReady:'t',cinderellaLightboxShown:'i',cinderellaLightboxWhere:'i',cinderellaLightboxClosing:'i',cinderellaLightboxClosed:'i'};
W.addEventListener('message',function(e){
  var m;
  if(UP&&e.source===UP){
    m=read(e.data,FROM_HOST);if(!m)return;
    if(m.name==='cinderellaEmbedLightboxOpened'){
      if(pending){clearTimeout(timer);openTok=pending.t;pending=null;mode='host';}
      /* A host that answered late after all: its view is the one that counts. */
      else if(mode==='band'){mode='host';localHide();upgrade();}
      return;
    }
    if(m.name==='cinderellaEmbedLightboxShown')shown(m.item);
    else if(m.name==='cinderellaEmbedLightboxWhere')say({cinderellaEmbedLightboxAt:{item:m.item,rect:where(m.item)}});
    else closed(m.item);
    return;
  }
  if(L.frame&&e.source===L.frame.contentWindow){
    m=read(e.data,FROM_VIEW);if(!m)return;
    if(m.name==='cinderellaLightboxReady'){L.ready=true;if(L.queue){var q=L.queue;L.queue=null;post(q);}}
    else if(m.name==='cinderellaLightboxShown'){if(L.on)shown(m.item);}
    else if(m.name==='cinderellaLightboxWhere'){if(L.on)localWhere(m.item);}
    else if(m.name==='cinderellaLightboxClosed'){if(L.on){localHide();closed(m.item);}}
  }
});

/* What the view document may ask this one directly. Same origin only: nobody else can. */
W.cinderellaStream={view:null,
  has:function(t){return !!byToken(t)||(!!SHOW&&SHOW===t)||(!!READ&&READ===t);},
  takeRead:function(t){if(!READ||READ!==t)return false;READ=null;return true;},
  open:function(){return !!(openTok||pending);},
  takeShow:function(t){if(!SHOW||SHOW!==t)return false;SHOW=null;return true;},
  picture:function(t){var el=byToken(t);if(!el||!el.hasAttribute('data-view'))return null;var m=el.tagName==='A'?el.querySelector('img'):el;if(!m)return null;
    if(m.tagName==='IMG')return m.complete&&m.naturalWidth>0?{el:m,w:m.naturalWidth,h:m.naturalHeight}:null;
    if(m.tagName==='VIDEO'){var r=pic(el).getBoundingClientRect();return {el:m.readyState>1?m:null,w:m.videoWidth||r.width,h:m.videoHeight||r.height};}
    return null;},
  quiet:function(){var P=W.cinderellaPlayer;
    if(P){P.pauseOthers(null);P.closeVideos(null);}
    else Array.prototype.forEach.call(D.querySelectorAll('audio,video'),function(m){if(!m.paused&&!m.classList.contains('gif-video'))m.pause();});}
};
upgrade();
if(W.MutationObserver)new MutationObserver(upgrade).observe(D.body,{childList:true,subtree:true});
})();`.replace('/*MSG_CORE*/', () => MSG_CORE);
